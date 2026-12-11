"""Synthetic acceptance cases for the Beta.10.1 review."""
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from velvet.scrape_retry_batches import RetryBatches
from . import test_auto_archive as archive_fixture


class DurableRetryTests(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path=Path(folder.name)/'test.db'
        self.sent=[]
        def send(ids,reviewed):
            self.assertTrue(reviewed)
            self.sent.append(ids)
            return dict(submitted=len(ids),skipped=0,failures=[])
        self.queue=RetryBatches(self.db,lambda ids:{'ready':ids},send,lambda:False)
        self.queue.launch=lambda ident:None
        self.ids=list(range(1,53))

    def db(self):
        conn=sqlite3.connect(self.path)
        conn.row_factory=sqlite3.Row
        return conn

    def test_fixed_scope_and_reopen(self):
        key=self.queue.create(self.ids)['id']
        self.assertEqual(key,self.queue.create(self.ids[::-1])['id'])
        self.queue.run(key)
        self.queue.run(key)
        self.assertEqual(self.sent,[self.ids[:50],self.ids[50:]])
        self.assertEqual(self.queue.history()[0]['submitted'],52)

    def test_stop_with_first_receipt_delayed(self):
        key=self.queue.create(self.ids)['id']
        sending=threading.Event();release=threading.Event()
        send=self.queue.send
        def delayed(ids,reviewed):
            sending.set();release.wait(5)
            return send(ids,reviewed)
        self.queue.send=delayed
        thread=threading.Thread(target=self.queue.run,args=(key,))
        thread.start()
        try:
            self.assertTrue(sending.wait(5))
            self.assertEqual(self.queue.history()[0]['inflight'],50)
            self.queue.stop(key)
        finally:
            release.set();thread.join(5)
        row=self.queue.history()[0]
        self.assertEqual((row['state'],row['submitted'],row['total']-row['cursor']),('stopped',50,2))

    def test_interrupted_delivery_never_replayed(self):
        key=self.queue.create(self.ids)['id']
        with self.db() as c:c.execute("UPDATE scrape_retry_batches SET state='sending',inflight=50")
        self.queue.recover();self.queue.run(key)
        self.assertEqual(self.sent,[])
        self.assertEqual(self.queue.history()[0]['uncertain'],50)


class ReviewFlowTests(unittest.TestCase):
    setUp=archive_fixture.ArchiveTests.setUp
    tearDown=archive_fixture.ArchiveTests.tearDown

    def test_scrape_outcome_precedence(self):
        for kind,details,expected in [
            ('not_found','sample: identity_mismatch','identity_mismatch'),
            ('retryable','sample: login_required','restricted'),
            ('retryable','sample: site_cooldown wait_until=1800000000','rate_limited'),
            ('not_found','sample: 未匹配','not_found'),
            ('retryable','sample: proxy_unreachable','retryable')]:
            with self.subTest(expected=expected):
                row=dict(retry_kind=kind,details=details,status='failed',remote_id=3)
                with self.app.db() as c:
                    c.execute("INSERT INTO scrape_jobs(code,status,retry_kind,details) VALUES(?,'failed',?,?)",(expected,kind,details))
                self.assertEqual(self.app.scrape_failure(row)['kind'],expected)
                self.assertIn(expected,[j['code'] for j in self.app.scrape_job_page({'status':['failed'],'reason':[expected]})['jobs']])

    def test_refused_and_unknown_delivery(self):
        for index,error in enumerate((ConnectionRefusedError(),TimeoutError())):
            with patch.object(self.app,'amane_request',side_effect=error):
                self.app.submit_scrape_codes(['TEST-'+str(index)])
        with self.app.db() as c:
            rows=c.execute('SELECT status,retry_kind FROM scrape_jobs ORDER BY id').fetchall()
        self.assertEqual(tuple(rows[0]),('failed','not_submitted'))
        self.assertEqual(rows[1][0],'submitting')

    def test_exact_subset_across_pages(self):
        for i in range(57):
            path=self.source/('DEMO-%03d.mp4'%i)
            path.write_bytes(b'demo')
            path.with_suffix('.srt').write_bytes(b'sub')
        self.app.INVENTORY.scan(self.device)
        target=str(self.target)
        result=self.archive.preview(self.device,target,'code')
        self.assertEqual(result['totals']['ready'],57)
        only=[result['items'][i]['relative'] for i in (0,54)]
        selected=self.archive.preview(self.device,target,'code',{'only':only})
        plan=self.archive.migrations.preview(self.device,target,'code',{'only':only},selected['digest'])
        self.assertEqual((plan['videos'],plan['attachments'],plan['total']),(2,2,4))
        self.assertEqual({Path(x['source']).stem for x in plan['items']},{Path(x).stem for x in only})
        self.assertEqual(self.archive.preview(self.device,target,'code',{'only':[]})['total'],0)
        with self.assertRaises(ValueError):self.archive.enable(self.device,target,'code',selected['digest'],{'only':only})
