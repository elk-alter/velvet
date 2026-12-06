"""Read the user's imported R18 mirror by catalog number, using a read-only transaction."""
import asyncio
import os
from .compat import Crawler,CrawlerProfile,MediaMetadata,RequestError,fold_number

class R18DevCrawler(Crawler):
    @classmethod
    def profile(cls):return CrawlerProfile('r18dev','https://r18.dev')

    async def fetch(self,query,options=None):
        dsn=os.environ.get('VELVET_R18_DSN')
        if not dsn:raise RequestError('尚未配置本地 R18 镜像',reason='mirror_required')
        return await asyncio.to_thread(self.lookup,dsn,query.number)

    @staticmethod
    def lookup(dsn,number):
        import psycopg
        from psycopg.rows import dict_row
        try:
            with psycopg.connect(dsn,connect_timeout=5,row_factory=dict_row) as c:
                c.execute('SET TRANSACTION READ ONLY')
                c.execute("SET LOCAL statement_timeout = '6s'")
                rows=c.execute("""SELECT content_id,dvd_id,title_ja,title_en,comment_ja,comment_en,
                    release_date,runtime_mins,jacket_full_url,jacket_thumb_url
                    FROM derived_video WHERE upper(dvd_id)=upper(%s) OR content_id=lower(%s) LIMIT 2""",
                    (number,number)).fetchall()
                if len(rows)!=1:return None
                r=rows[0]
                if not any(fold_number(r[k] or '')==fold_number(number) for k in ('dvd_id','content_id')):return None
                return MediaMetadata(number=number,title=r['title_ja'] or r['title_en'],plot=r['comment_ja'] or r['comment_en'],
                    release=str(r['release_date'] or ''),runtime=r['runtime_mins'],thumb_urls=[r['jacket_full_url']] if r['jacket_full_url'] else [],
                    poster_urls=[r['jacket_thumb_url']] if r['jacket_thumb_url'] else [])
        except psycopg.Error:raise RequestError('无法读取 R18 镜像，请检查连接和表结构',reason='mirror_unavailable') from None
