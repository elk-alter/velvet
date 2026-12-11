"""Sanitized source inventory. Never expose upstream configuration secrets."""
import json
from pathlib import Path

CATALOG = json.loads(Path(__file__).with_name('sources.json').read_text(encoding='utf-8'))
NATIVE_SOURCES = tuple(row['id'] for row in CATALOG)

# General-purpose fallbacks first. Specialist services only run for matching routes.
RECOMMENDED=('javbus','javdb','fc2','freejavbt','airav','avbase','jav321','xcity','javlibrary',
             'fc2club','fc2ppvdb','official','prestige','mgstage','faleno','dahlia','kin8','giga',
             'getchu','dmm','avsox','iqqtv','r18dev','theporndb')

def transport_defaults(config):
    if config.get('scrape_strategy') == 'auto':
        return {'timeout': 8, 'retries': 0}
    return {'timeout': 20, 'retries': 1}


def route_for(code,enabled,smart=False,site_options=None):
    import os,re
    fc2=bool(re.fullmatch(r'FC2-(?:PPV-)?\d+',code,re.I))
    eligible=({'fc2','fc2club','fc2ppvdb','freejavbt','airav','javdb','theporndb'} if fc2
              else set(NATIVE_SOURCES)-{'fc2','fc2club','fc2ppvdb'})
    if smart:
        specialists={'kin8':r'(?:KIN8|K8)','faleno':r'(?:FSDSS|FADSS|MGOLD|JIMMY)',
                     'dahlia':r'DLDSS','prestige':r'(?:ABP|ABW|ABS|PRED|CHN|DOC)',
                     'mgstage':r'\d{2,}[A-Z]','getchu':r'(?:GETCHU-|\d+$)'}
        for site,pattern in specialists.items():
            if not re.match(pattern,code,re.I):eligible.discard(site)
        if not os.environ.get('VELVET_R18_DSN'):eligible.discard('r18dev')
        if not (site_options or {}).get('theporndb',{}).get('api_token'):eligible.discard('theporndb')
    return [source for source in enabled if source in eligible]

class SourceCatalog:
    def __init__(self,config):
        self.config=config

    def snapshot(self,refresh=False):
        cfg=self.config()
        enabled=set(cfg.get('scrape_sources',NATIVE_SOURCES))
        return {'items':[dict(row,native=True,native_enabled=row['id'] in enabled,kinds=[]) for row in CATALOG],
                'engine':'builtin','strategy':cfg.get('scrape_strategy','auto'),
                'field_priority':bool(cfg.get('scrape_field_priority')),
                'order':[s for s in cfg.get('scrape_sources',NATIVE_SOURCES) if s in NATIVE_SOURCES],
                'priorities':{field:[s for s in values if s in enabled and s in NATIVE_SOURCES]
                              for field,values in cfg.get('scrape_field_priority',{}).items()
                              if isinstance(values,list) and field in ('title','actors','tags','studio','release','plot',
                                  'poster_urls','thumb_urls','runtime','series','directors','publisher')},
                'recommended':list(RECOMMENDED),'automatic':bool(cfg.get('auto_scrape',True)),
                'proxy_enabled':bool(cfg.get('scrape_proxy'))}
