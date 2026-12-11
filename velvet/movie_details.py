"""Bounded per-work/version/part reads; no hierarchy hydration or media writes."""
from .library_query import LibraryQueryChanged
from .media_companions import SUBTITLE_EXTENSIONS
from .media_presentation import resolution_label
from .library_governance import actor_state,actor_names,display_tags
from pathlib import Path
import json
import uuid


class MovieDetails:
    # Preserve legacy quality/duplicate ordering, including the original first-seen tie.
    ORDER="""b.all_missing,b.preferred DESC,b.min_height DESC,b.total_size DESC,
        b.version_mtime DESC,b.version_first_id,b.version_key"""
    LABELS={'censored':'有码','uncensored':'无码','unknown':'未知','mixed':'分段标记不一致'}

    def __init__(self,browse,review):
        self.browse,self.review=browse,review
        self.epoch=uuid.uuid4().hex

    @staticmethod
    def number(query,key,default,minimum=0,maximum=None):
        value=int(str(query.get(key,default)))
        if value<minimum:raise ValueError('分页参数无效：'+key)
        return min(value,maximum) if maximum else value

    def header(self,row):
        height=int(row['min_height'] or 0)
        resolution=resolution_label(height)
        path=Path(row['path']);label=(path.parent.name+' / '+path.name).strip(' /')
        return {'version_key':row['version_key'],'resume_id':row['id'] if row['all_missing'] else row['resume_id'],
                'part_count':row['part_count'],'height':height,'size':row['total_size'],'duration':row['total_duration'],
                'watched':bool(row['all_watched']),'position':row['max_position'],'missing':bool(row['all_missing']),
                'preferred':bool(row['preferred']),'resolution_label':resolution,
                'codec':row['codec'] or '', 'estimated_bitrate':round(row['total_size']*8/row['total_duration']) if row['total_duration'] and row['total_duration']>0 and row['total_size'] else None,
                'version_label':label[:120]+' · '+('最低 ' if row['part_count']>1 and height else '')+resolution+' · '+self.LABELS[row['censorship']]+' · '+(row['codec'] or '未知编码')}

    @staticmethod
    def source_summary(raw):
        try:
            snapshot=json.loads(raw or '{}')
        except (ValueError,TypeError):
            return {}
        if not isinstance(snapshot,dict):
            return {}
        result={}
        for key in ('publisher','series'):
            value=snapshot.get(key)
            if isinstance(value,str) and value.strip():result[key]=value.strip()
        directors=snapshot.get('directors')
        if isinstance(directors,list):
            result['directors']=[name.strip() for name in directors if isinstance(name,str) and name.strip()]
        for key in ('runtime','score'):
            value=snapshot.get(key)
            if type(value) in (int,float) and 0<value<100000:
                result[key]=value
        sources=snapshot.get('field_sources')
        if isinstance(sources,dict) and isinstance(sources.get('score'),str):
            result['score_source']=sources['score']
        score_source=result.get('score_source','').casefold()
        scale={'javdb':5,'javlibrary':10}.get(score_source)
        if scale is None:
            scale=snapshot.get('score_scale')
        if type(scale) in (int,float) and scale>0 and result.get('score',0)<=scale:
            result['score_max']=scale
        return result

    def compare_versions(self, connection, movie_key, versions):
        keys=[version['version_key'] for version in versions]
        placeholders=','.join('?' for _ in keys)
        checks={}
        quality={}
        reviews=connection.execute(f"""
            SELECT l.version_key,r.* FROM media_links l
            JOIN browse_projection p ON p.video_id=l.video_id AND p.visible=1
            JOIN videos v ON v.id=l.video_id AND COALESCE(v.missing,0)=0
            JOIN file_reviews r ON r.video_id=v.id AND r.size=v.size AND r.mtime=v.mtime
            WHERE l.movie_key=? AND l.version_key IN ({placeholders})
                AND COALESCE(r.auto_status,'')!='stale' AND COALESCE(r.result,'')!='changed'
        """,(movie_key,*keys))
        for row in reviews:
            key=row['version_key']
            counts=checks.setdefault(key,{'passed':0,'errors':0,'probe_errors':0})
            field={'passed':'passed','decode_error':'errors','probe_error':'probe_errors'}.get(row['result'])
            if field:
                counts[field]+=1
            record=dict(row)
            issues=self.review.describe(record,record,0)['issues']
            signals={(issue['source'],issue.get('label') or issue['code']) for issue in issues
                     if issue['source'] in ('manual','automatic','automatic_confirmed')}
            by_signal=quality.setdefault(key,{})
            for signal in signals:
                by_signal[signal]=by_signal.get(signal,0)+1
        devices = [(Path(r['root']),r['id'],r['snapshot']) for r in connection.execute("""
            SELECT d.root,d.id,(SELECT id FROM inventory_snapshots WHERE device_id=d.id
                AND state IN ('done','partial') ORDER BY created DESC,id DESC LIMIT 1) AS snapshot
            FROM storage_devices d""") if r['snapshot']]
        paths=dict(connection.execute(
            f"SELECT version_key,path FROM browse_version_rows WHERE movie_key=? AND version_key IN ({placeholders})",
            (movie_key,*keys)))
        for version in versions:
            version['representative_path']=paths.get(version['version_key'],'')
            version['parts_evidence'] = self.part_evidence(connection,movie_key,version['version_key'],devices)
            key=version['version_key']
            version['checks']=checks.get(key,{'passed':0,'errors':0,'probe_errors':0})
            version['quality_evidence']=[{'source':source,'label':label,'parts':count}
                for (source,label),count in sorted(quality.get(key,{}).items())]
        return versions

    @staticmethod
    def part_evidence(c,movie,version,devices):
        previous = offline = missing = inspected = 0
        gaps, formats = [], set()
        for part in c.execute("""SELECT l.part_no,v.path,v.size,v.mtime,v.missing FROM media_links l
                JOIN videos v ON v.id=l.video_id JOIN browse_projection p ON p.video_id=v.id AND p.visible=1
                WHERE l.movie_key=? AND l.version_key=? ORDER BY l.part_no""",(movie,version)):
            number = part['part_no']
            if number > previous+1:
                missing += number-previous-1
                if len(gaps)<5:
                    gaps.append([previous+1,number-1])
            previous = max(previous,number)
            offline += bool(part['missing'])
            path = Path(part['path'])
            for root,device,snapshot in devices:
                if not path.is_relative_to(root):
                    continue
                row = c.execute("""SELECT companions,mtime_ns FROM inventory_files WHERE device_id=?
                    AND relative_path=? AND snapshot=? AND size=?""",
                    (device,path.relative_to(root).as_posix(),snapshot,part['size'])).fetchone()
                if not row or abs(row['mtime_ns']/1e9-(part['mtime'] or 0))>0.000001:
                    continue
                inspected += 1
                for resource in json.loads(row['companions'] or '[]'):
                    suffix = Path(resource.get('name','')).suffix.lower()
                    if resource.get('available') and not resource.get('shared') and suffix in SUBTITLE_EXTENSIONS:
                        formats.add(suffix[1:].upper())
                break
        return {'gaps':gaps,'gap_count':missing,'offline':offline,'inventory_parts':inspected,
                'subtitle_formats':sorted(formats)}

    def query(self,query):
        ident=self.number(query,'id',0,1)
        exact=str(query.get('exact','0'))
        if exact not in ('0','1'):raise ValueError('精确文件参数无效')
        voffset=self.number(query,'version_offset',0)
        vlimit=self.number(query,'version_limit',10,1,20)
        plimit=self.number(query,'part_limit',20,1,50)
        self.browse.refresh()
        with self.browse.db() as c:
            c.execute('BEGIN')
            revision=c.execute('SELECT revision FROM browse_state WHERE id=1').fetchone()[0]
            revision=self.epoch+':'+str(revision)
            if 'revision' in query and str(query['revision'])!=str(revision):raise LibraryQueryChanged('作品资料已更新，请重新打开作品后翻页')
            anchor=c.execute('SELECT l.movie_key,l.version_key FROM media_links l JOIN browse_projection p ON p.video_id=l.video_id AND p.visible=1 WHERE l.video_id=?',(ident,)).fetchone()
            if not anchor:raise ValueError('作品不存在或已排除')
            key=anchor['movie_key']
            edit_count=c.execute('SELECT COUNT(*) FROM media_links l JOIN videos v ON v.id=l.video_id WHERE l.movie_key=?',(key,)).fetchone()[0]
            totals=c.execute('SELECT COUNT(*),SUM(part_count),MAX(movie_favorite),MAX(movie_mtime),MAX(CASE WHEN any_missing=0 THEN min_height ELSE 0 END) FROM browse_version_rows WHERE movie_key=?',(key,)).fetchone()
            if not totals[0]:raise ValueError('作品不存在或已排除')
            default=c.execute('SELECT b.* FROM browse_version_rows b WHERE b.movie_key=? ORDER BY b.preference_rank,'+self.ORDER+' LIMIT 1',(key,)).fetchone()
            default_header=self.header(default)
            if exact=='0':ident=default_header['resume_id']
            selected_raw=c.execute('SELECT v.*,l.movie_key,l.version_key,l.part_no,l.manual AS relation_manual FROM videos v JOIN media_links l ON l.video_id=v.id JOIN browse_projection p ON p.video_id=v.id AND p.visible=1 WHERE v.id=? AND l.movie_key=?',(ident,key)).fetchone()
            if not selected_raw:raise LibraryQueryChanged('播放文件已变化，请重新打开作品')
            version=selected_raw['version_key']
            active=self.header(c.execute('SELECT * FROM browse_version_rows WHERE movie_key=? AND version_key=?',(key,version)).fetchone())
            if voffset>=totals[0]:raise ValueError('版本页码超出范围')
            versions=[self.header(r) for r in c.execute('SELECT b.* FROM browse_version_rows b WHERE b.movie_key=? ORDER BY '+self.ORDER+' LIMIT ? OFFSET ?',(key,vlimit,voffset))]
            if query.get('compare')=='1':
                for pinned in (active,default_header):
                    if not any(version['version_key']==pinned['version_key'] for version in versions):versions.append(pinned)
                return {'versions':self.compare_versions(c,key,versions)}
            if 'part_offset' in query:poffset=self.number(query,'part_offset',0)
            else:
                before=c.execute('SELECT COUNT(*) FROM media_links l JOIN browse_projection p ON p.video_id=l.video_id AND p.visible=1 WHERE l.movie_key=? AND l.version_key=? AND (l.part_no<? OR (l.part_no=? AND l.video_id<?))',(key,version,selected_raw['part_no'],selected_raw['part_no'],ident)).fetchone()[0]
                poffset=(before//plimit)*plimit
            if poffset>=active['part_count']:raise ValueError('分段页码超出范围')
            raw_parts=c.execute('SELECT v.*,l.movie_key,l.version_key,l.part_no,l.manual AS relation_manual FROM media_links l JOIN videos v ON v.id=l.video_id JOIN browse_projection p ON p.video_id=v.id AND p.visible=1 WHERE l.movie_key=? AND l.version_key=? ORDER BY l.part_no,v.id LIMIT ? OFFSET ?',(key,version,plimit,poffset)).fetchall()
            def present(raw):
                row=self.browse.core.present(dict(raw));row['part_index']=raw['part_no'];row.pop('part_no',None)
                return row
            parts=[present(r) for r in raw_parts]
            selected=next((r for r in parts if r['id']==ident),None)
            if selected is None:selected=present(selected_raw)
            selected=dict(selected,source_summary=self.source_summary(selected_raw['amane_snapshot']),
                          catalog_actors=actor_names(actor_state(c),ident,selected['actors']),
                          catalog_tags=display_tags(selected,self.browse.config().get('tag_aliases',{})))
            files=parts if any(p['id']==ident for p in parts) else parts+[selected]
            next_row=c.execute('SELECT v.id,v.missing FROM media_links l JOIN videos v ON v.id=l.video_id JOIN browse_projection p ON p.video_id=v.id AND p.visible=1 WHERE l.movie_key=? AND l.version_key=? AND (l.part_no>? OR (l.part_no=? AND v.id>?)) ORDER BY l.part_no,v.id LIMIT 1',(key,version,selected['part_index'],selected['part_index'],ident)).fetchone()
            # SQL selects a version without indexed missing parts; no media is probed.
            quality_context=[{'_versions':[{'height':active['height'],'_parts':files},{'height':totals[4] or 0,'_parts':[]}]}]
            review=self.review.snapshot(files,quality_context,connection=c)
            detail={'movie_key':key,'default_version_key':default_header['version_key'],'default_version':default_header,'selected':selected,'active_version':active,
                    'total_files':totals[1],'edit_file_count':edit_count,'favorite':bool(totals[2]),'mtime':totals[3],'revision':revision,
                    'versions':{'items':versions,'offset':voffset,'limit':vlimit,'total':totals[0]},
                    'parts':{'items':parts,'offset':poffset,'limit':plimit,'total':active['part_count']},'next':dict(next_row) if next_row else None}
        return {'detail':detail,'review':review}

    def for_edit(self,ident,maximum):
        maximum=int(maximum)
        if not 1<=maximum<=100:raise ValueError('关系编辑范围必须在1–100个文件内')
        self.browse.refresh()
        with self.browse.db() as c:
            # The connection's application mutex spans this check and legacy hydration.
            anchor=c.execute('SELECT l.movie_key FROM media_links l JOIN browse_projection p ON p.video_id=l.video_id AND p.visible=1 WHERE l.video_id=?',(int(ident),)).fetchone()
            if not anchor:raise ValueError('作品不存在或已排除')
            total=c.execute('SELECT COUNT(*) FROM media_links l JOIN videos v ON v.id=l.video_id WHERE l.movie_key=?',(anchor[0],)).fetchone()[0]
            if total>maximum:raise ValueError(f'该作品包含超过{maximum}个索引文件，请仅编辑当前文件或缩小范围')
            works=self.browse.core.hierarchy(movie_key=anchor[0])
            if not works:raise ValueError('作品不存在或已排除')
            return works[0]
