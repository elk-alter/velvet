"""Fixed, durable scopes for confirmed scraper submissions."""
import hashlib
import json
import threading
import time


class RetryBatches:
    def __init__(self,db,review,send,halt):
        self.db,self.review,self.send,self.halt=db,review,send,halt
        self.worker=threading.Lock()
        self.ensure()

    def ensure(self):
        with self.db() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS scrape_retry_batches(
                id TEXT PRIMARY KEY,scope TEXT NOT NULL,state TEXT NOT NULL,created REAL NOT NULL,
                cursor INTEGER DEFAULT 0,inflight INTEGER DEFAULT 0,submitted INTEGER DEFAULT 0,
                skipped INTEGER DEFAULT 0,uncertain INTEGER DEFAULT 0,stop INTEGER DEFAULT 0)""")

    def recover(self):
        with self.db() as c:
            c.execute("""UPDATE scrape_retry_batches SET state='review',uncertain=uncertain+inflight,
                cursor=cursor+inflight,inflight=0 WHERE state='sending'""")
            ready=[row[0] for row in c.execute("SELECT id FROM scrape_retry_batches WHERE state='queued'")]
        for ident in ready:self.launch(ident)

    def create(self,ids):
        if not isinstance(ids,list) or not 1<=len(ids)<=5000 or any(type(i)!=int or i<=0 for i in ids):
            raise ValueError('重试范围须含 1–5000 个已确认的任务')
        scope=json.dumps(sorted(set(ids)))
        ident=hashlib.sha256(scope.encode()).hexdigest()
        with self.db() as c:
            inserted=c.execute("INSERT OR IGNORE INTO scrape_retry_batches(id,scope,state,created) VALUES(?,?,'queued',?)",(ident,scope,time.time())).rowcount
        if inserted:self.launch(ident)
        return {'id':ident}

    def launch(self,ident):
        threading.Thread(target=self.run,args=(ident,),daemon=True).start()

    def run(self,ident):
        with self.worker:
            while not self.halt():
                with self.db() as c:
                    c.execute('BEGIN IMMEDIATE')
                    row=c.execute("SELECT * FROM scrape_retry_batches WHERE id=? AND state='queued'",(ident,)).fetchone()
                    if not row:return
                    ids=json.loads(row['scope'])[row['cursor']:row['cursor']+50]
                    if not ids or row['stop']:
                        c.execute('UPDATE scrape_retry_batches SET state=? WHERE id=?',('stopped' if ids else 'done',ident))
                        return
                    c.execute("UPDATE scrape_retry_batches SET state='sending',inflight=? WHERE id=?",(len(ids),ident))
                submitted=uncertain=skipped=0
                try:
                    ready=self.review(ids)['ready']
                    skipped=len(ids)-len(ready)
                    if ready:
                        outcome=self.send(ready,reviewed=True)
                        submitted=outcome['submitted']
                        refused=sum(f.get('delivery')=='not_submitted' for f in outcome['failures'])
                        skipped+=outcome['skipped']+refused
                        uncertain=len(outcome['failures'])-refused
                except Exception:
                    # Delivery evidence may be incomplete. Never replay a claimed chunk.
                    uncertain=len(ids)-skipped
                with self.db() as c:
                    c.execute("""UPDATE scrape_retry_batches SET state=?,cursor=cursor+inflight,inflight=0,
                        submitted=submitted+?,skipped=skipped+?,uncertain=uncertain+? WHERE id=?""",
                        ('review' if uncertain else 'queued',submitted,skipped,uncertain,ident))
                if uncertain:return

    def stop(self,ident):
        with self.db() as c:
            c.execute("""UPDATE scrape_retry_batches SET stop=1,state=CASE WHEN state IN ('queued','review') THEN 'stopped' ELSE state END
                       WHERE id=? AND state IN ('queued','sending','review')""",(ident,))
        return {'ok':True}

    def history(self):
        with self.db() as c:
            return [dict(row) for row in c.execute("""SELECT id,state,created,json_array_length(scope) AS total,
                cursor,inflight,submitted,skipped,uncertain,stop FROM scrape_retry_batches ORDER BY created DESC LIMIT 20""")]
