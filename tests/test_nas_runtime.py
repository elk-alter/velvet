"""Exercise server authentication, configured media roots and read-only access."""
import base64
from urllib.parse import urlencode
from unittest import TestCase
from http.client import HTTPConnection
import json

from . import test_library_query as fixtures


class NASRuntimeTests(TestCase):
    setUp=fixtures.LibraryQueryHTTPTests.setUp
    tearDown=fixtures.LibraryQueryHTTPTests.tearDown
    video=fixtures.LibraryQueryHTTPTests.video
    add=fixtures.LibraryQueryHTTPTests.add

    def call(self,path,data=None,auth=True,token=True,extra=None):
        headers=dict(extra or {})
        if auth:
            credential=f'{self.app.USER}:{self.app.PASSWORD}'.encode()
            headers['Authorization']='Basic '+base64.b64encode(credential).decode()
        if data is not None:
            headers['Content-Type']='application/json'
            if token:headers['X-Velvet-Token']=self.app.TOKEN
        connection=HTTPConnection('127.0.0.1',self.server.server_port,timeout=10)
        try:
            connection.request('POST' if data is not None else 'GET',path,
                               json.dumps(data) if data is not None else None,headers)
            response=connection.getresponse()
            return response.status,dict(response.getheaders()),response.read()
        finally:
            connection.close()

    def test_scoped_server_import_and_authenticated_playback(self):
        self.root=self.root.resolve()
        media=self.root.resolve()/'Media'
        media.mkdir()
        self.app.NAS=True
        self.app.MEDIA_ROOT=media
        self.app.USER,self.app.PASSWORD='fixture','synthetic-password'
        ident=self.video('Media/Example.mp4','DEMO-17')
        for route in ('/','/workflow.js','/api/server-media',f'/media/{ident}'):
            self.assertEqual(self.call(route,auth=False)[0],401)
        status,_,body=self.call('/api/server-media')
        self.assertEqual(status,200)
        self.assertEqual(json.loads(body)['state'],'ready')
        self.assertEqual(self.call('/api/libraries',{'path':str(media)},token=False)[0],403)
        outside={'path':str(self.root.resolve()),'alias':'Synthetic outside'}
        for route in ('/api/folder','/api/libraries','/api/storage/register'):
            self.assertEqual(self.call(route,outside)[0],400)
        self.assertEqual(self.call('/api/libraries',{'path':str(media),'automation':'off'})[0],200)
        self.assertEqual(self.call('/api/storage/directories?'+urlencode(outside))[0],400)
        status,headers,body=self.call(f'/media/{ident}',extra={'Range':'bytes=0-3'})
        self.assertEqual((status,body),(206,b'synt'))
        self.assertEqual(headers['Content-Range'],'bytes 0-3/9')
        self.assertEqual(self.call(f'/media/{self.ident}')[0],404)
        self.assertEqual(self.call('/api/organization/approve',{})[0],409)
