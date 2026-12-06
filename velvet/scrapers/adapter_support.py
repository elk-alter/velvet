"""Shared parsing primitives for the additional native providers."""
import json
import re
from enum import Enum
from pydantic import BaseModel, ConfigDict
from parsel import Selector
from .compat import (ActorGender,Crawler,CrawlerProfile,FailureReason,FetchOptions,FilmActor,
    MediaMetadata,RequestError,SearchQuery,SiteName,SourceError,film_actors,fold_number,is_same_number,
    leading_token,number_variants,parse_western_number,select_number_index)

class StrEnum(str,Enum):
    def __str__(self):return self.value

class ResponseModel(BaseModel):
    model_config=ConfigDict(extra='ignore',populate_by_name=True)

class Language(StrEnum):
    JP='ja'
    EN='en'
    ZH_CN='zh-CN'
    ZH_TW='zh-TW'

class SourceTrait:
    MULTI_LANGUAGE='language'
    USES_FILE_HASH='hash'
    NEEDS_PARTIAL='partial'

class CSSSelector(str):pass

def extract_all_texts(html,*selectors):
    for selector in selectors:
        if isinstance(selector,CSSSelector):fields=html.css(selector).getall()
        elif isinstance(selector,re.Pattern):fields=html.re(selector)
        else:fields=html.xpath(selector).getall()
        values=list(dict.fromkeys(s.strip() for s in fields if s and s.strip()))
        if values:return values
    return []

def extract_text(html,*selectors):
    return next(iter(extract_all_texts(html,*selectors)),'')

def next_data_props(html):
    try:return json.loads(Selector(text=html).css('script#__NEXT_DATA__::text').get() or '{}')['props']['pageProps']
    except (ValueError,KeyError,TypeError):return None

def parse_detail(*args,**kwargs):return '来源字段格式发生变化'

def fold_studio(value):return re.sub(r'[^a-z0-9]','',(value or '').casefold())

class NumberMatch(Enum):
    EXACT=1
    WITHOUT_LEADING_DIGITS=2
    NONE=0

def number_match(left,right):
    return NumberMatch.EXACT if is_same_number(left,right) else NumberMatch.NONE
