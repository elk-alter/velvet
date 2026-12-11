"""Bounded, cancellable read-only previews. Execution always revalidates the snapshot."""
import threading
import time
import uuid


class ArchivePreviews:
    def __init__(self,archive):
        self.archive=archive
        self.lock=threading.Lock()
        self.items={}

    def start(self,device,target,layout,options):
        with self.lock:
            for ident,old in list(self.items.items()):
                if time.monotonic()-old['created']>900:
                    old['cancel'].set()
                    del self.items[ident]
            if len(self.items)>=4:
                finished=next((i for i,r in self.items.items() if r['state']!='running'),None)
                if finished is None:raise ValueError('已有试算正在运行，请稍后重试')
                del self.items[finished]
            ident=uuid.uuid4().hex
            record=dict(state='running',phase='正在读取盘点',created=time.monotonic(),cancel=threading.Event(),processed=0)
            self.items[ident]=record
        def work():
            try:
                with self.archive.organization.jobs.leases.hold('archive-preview'):
                    def check():
                        record['processed']+=1
                        record['phase']='正在计算目标路径'
                        return record['cancel'].is_set()
                    plan,proofs=self.archive._plan(device,target,layout,options,cancel=check)
                    record['phase']='正在核对附件与可用空间'
                    result=self.archive._summary(plan,proofs)
                with self.lock:
                    if not record['cancel'].is_set():record.update(result=result,state='done')
            except Exception as error:
                with self.lock:
                    if not record['cancel'].is_set():record.update(state='error',message=str(error))
        threading.Thread(target=work,daemon=True).start()
        return {'id':ident}

    def page(self,ident,state='all',offset=0,cancel=False,group=None,category=None):
        with self.lock:
            record=self.items.get(ident)
            if not record:raise ValueError('试算已过期，请重新预览')
            if cancel:
                record['cancel'].set()
                del self.items[ident]
                return {'state':'cancelled'}
            if record['state']!='done':
                return {k:v for k,v in record.items() if k in ('state','phase','message','processed')}
            if state not in ('all','batch','migration-batch','ready','review','review-groups','archived','working'):raise ValueError('无效的状态筛选')
            result=record['result']
            rows=result['items']
            if category:rows=[r for r in rows if r.get('category')==category]
            if group:rows=[r for r in rows if r['group']==group]
            if state=='batch':rows=[r for r in rows if r.get('in_batch')]
            elif state=='migration-batch':rows=[r for r in rows if r.get('in_migration')]
            elif state=='review-groups':
                groups={}
                for item in rows:
                    if item['state']!='review':continue
                    if item['group'] not in groups:groups[item['group']]=dict(item,group_count=0)
                    groups[item['group']]['group_count']+=1
                rows=list(groups.values())
            elif state!='all':rows=[r for r in rows if r['display_state']==state]
            offset=max(0,int(offset))
            return {k:v for k,v in result.items() if k!='items'}|dict(state='done',items=rows[offset:offset+50],offset=offset,matched=len(rows))
