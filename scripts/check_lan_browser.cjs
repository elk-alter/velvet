const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const channel = process.env.VELVET_BROWSER_CHANNEL;
  const browser = await chromium.launch(channel ? {channel, headless:true} : {headless:true});
  try {
    const local = await browser.newPage();
    await local.goto(process.env.VELVET_TEST_LOCAL + '/?manage=lan');
    await local.getByLabel('网卡和地址').selectOption('127.0.0.1');
    assert.equal(await local.getByLabel('端口').inputValue(),new URL(process.env.VELVET_TEST_LOCAL).port);
    await local.getByLabel('端口').fill(process.env.VELVET_TEST_PORT);
    await local.getByLabel('管理员账号').fill(process.env.VELVET_TEST_USER);
    await local.getByLabel('管理员密码').fill(process.env.VELVET_TEST_PASSWORD);
    await local.getByLabel('添加只读观看账号').check();
    await local.getByLabel('观看账号',{exact:true}).fill(process.env.VELVET_TEST_VIEWER);
    await local.getByLabel('观看密码',{exact:true}).fill(process.env.VELVET_TEST_VIEWER_PASSWORD);
    await local.getByLabel('shared',{exact:true}).check();
    await local.getByRole('button',{name:'启用 HTTPS 访问'}).click();
    await local.getByText('局域网已启用',{exact:true}).waitFor();
    await local.getByAltText('局域网连接地址二维码').waitFor();
    const certificate = await local.request.get(process.env.VELVET_TEST_LOCAL + '/api/lan/certificate');
    assert.equal(certificate.status(),200);
    assert.equal(certificate.headers()['content-type'],'application/x-x509-ca-cert');
    const viewerContext = await browser.newContext({viewport:{width:390,height:844}, ignoreHTTPSErrors:true});
    const page = await viewerContext.newPage();
    const freshLogin = await page.goto(process.env.VELVET_TEST_ADDRESS);
    assert.equal(freshLogin.status(),200);
    await page.getByRole('heading', {name:'登录 Velvet'}).waitFor();
    for (const [asset, type] of [['appearance.js','javascript'],['glass-controls.js','javascript'],['glass-controls.css','css'],['liquid-glass.css','css']]) {
      const response = await page.request.get(process.env.VELVET_TEST_ADDRESS + '/login-ui/' + asset);
      assert.equal(response.status(), 200);
      assert.ok(response.headers()['content-type'].includes(type));
    }
    for (const path of ['/login-ui/app.py','/api/library','/login-ui/lan-viewer.js']) {
      const response = await page.request.get(process.env.VELVET_TEST_ADDRESS + path, {maxRedirects:0});
      assert.ok([302,303,401,403,404].includes(response.status()), path + ' ' + response.status());
    }
    await page.getByLabel('账号').fill(process.env.VELVET_TEST_USER);
    await page.getByLabel('密码').fill(process.env.VELVET_TEST_PASSWORD);
    await page.getByLabel('在此设备保持登录 30 天').check();
    const login = page.waitForResponse(response => response.url().endsWith('/api/lan/session'));
    await page.getByRole('button',{name:'登录',exact:true}).click();
    assert.equal((await login).status(),303);
    const remembered=(await viewerContext.cookies()).find(c=>c.name==='__Host-velvet-lan');
    assert.ok(remembered.httpOnly && remembered.secure && remembered.expires-Date.now()/1000 > 29*86400);
    const reopened=await viewerContext.newPage();
    await reopened.goto(process.env.VELVET_TEST_ADDRESS);
    await reopened.locator('#grid .movieCard').first().waitFor();
    await reopened.close();
    const card = page.locator('#grid .movieCard[data-video-id="1"]');
    await card.waitFor();
    const picoAgent = () => Object.defineProperty(navigator,'userAgent',{value:'PicoBrowser/1.0 PICO 4',configurable:true});
    let playerTickets = 0;
    page.on('request', req => { if (new URL(req.url()).pathname === '/api/lan/player') playerTickets++; });
    await page.evaluate(picoAgent);
    await card.click();
    await page.getByRole('button',{name:'VR 全屏播放'}).click();
    await page.waitForFunction(() => document.fullscreenElement === document.querySelector('#player') && document.fullscreenElement.currentTime > 0);
    await page.evaluate(() => document.exitFullscreen());
    await page.getByRole('link',{name:'选择 VR 画面格式'}).waitFor();
    assert.equal(playerTickets,0);
    await page.evaluate(() => {delete navigator.userAgent;});
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('detail').open);
    await page.locator('#grid .movieCard[data-video-id="2"]').click();
    await page.getByRole('button',{name:'在主机上播放',exact:true}).waitFor();
    await page.locator('#filmEditor > summary').click();
    await page.getByRole('button',{name:'在主机打开目录',exact:true}).waitFor();
    await page.locator('#filmEditor > summary').click();
    await page.locator('#detail button[onclick="internalPlay()"]').click();
    await page.getByText('浏览器无法播放此格式，可以用手机播放器直接串流。',{exact:true}).waitFor();
    await page.locator('#playbackRecovery button').click();
    const nplayer = await page.getByRole('link',{name:'在 nPlayer 播放'}).getAttribute('href');
    const infuse = new URL(await page.getByRole('link',{name:'在 Infuse 播放'}).getAttribute('href'));
    const vlc = new URL(await page.getByRole('link',{name:'在 VLC 播放'}).getAttribute('href'));
    assert.match(nplayer,/^nplayer-https:\/\/127\.0\.0\.1:\d+\/stream\/2\.wmv\?key=/);
    assert.equal(vlc.searchParams.get('url'),nplayer.slice('nplayer-'.length));
    assert.equal(infuse.protocol,'infuse:');
    assert.equal(infuse.pathname,'/play');
    assert.equal(infuse.searchParams.get('url'),nplayer.slice('nplayer-'.length));
    const playerResponse = await page.request.get(nplayer.slice('nplayer-'.length),{headers:{Cookie:'',Range:'bytes=0-15'}});
    assert.equal(playerResponse.status(),206);
    assert.equal((await playerResponse.body()).length,16);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('detail').open);
    await page.getByRole('button',{name:'切换侧栏'}).click();
    await page.locator('button[data-manage="settings"]').click();
    const backup = await page.evaluate(async () => {
      const context = await (await fetch('/api/context')).json();
      const response = await fetch('/api/backup', {method:'POST',
        headers:{'Content-Type':'application/json', 'X-Velvet-Token':context.token}, body:'{}'});
      return {owner:context.lan_owner,status:response.status};
    });
    assert.deepEqual(backup, {owner:true,status:200});
    await page.getByRole('combobox',{name:'切换设置分区'}).selectOption('backups');
    await page.getByRole('heading',{name:'备份状态'}).waitFor();
    await page.getByRole('button',{name:'校验',exact:true}).first().click();
    await page.locator('.settingsFacts dd').filter({hasText:'通过'}).waitFor();
    await page.getByRole('button',{name:'切换侧栏'}).click();
    await page.getByRole('button',{name:'退出局域网登录'}).click();
    await page.getByRole('heading',{name:'登录 Velvet'}).waitFor();
    assert.equal(await page.evaluate(async () => (await fetch('/api/context')).status),401);
    await page.getByLabel('账号').fill(process.env.VELVET_TEST_VIEWER);
    await page.getByLabel('密码').fill(process.env.VELVET_TEST_VIEWER_PASSWORD);
    await page.getByRole('button',{name:'登录',exact:true}).click();
    await page.getByRole('heading',{name:'共享片库'}).waitFor();
    await page.locator('#items .poster img[src="/thumb/1-cover.jpg"]').waitFor();
    await page.getByRole('button',{name:'隐藏封面'}).click();
    assert.equal(await page.getByRole('button',{name:'隐藏封面'}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#items .poster img').count(),0);
    await page.getByRole('searchbox').fill('absent');
    await page.getByRole('button',{name:'搜索',exact:true}).click();
    await page.getByText('没有匹配的作品').waitFor();
    await page.getByRole('searchbox').fill('Synthetic');
    await page.getByRole('button',{name:'搜索',exact:true}).click();
    await page.evaluate(picoAgent);
    await page.locator('#items .card').click();
    const beforeHeadset = playerTickets;
    await page.getByRole('button',{name:'VR 全屏播放'}).click();
    await page.waitForFunction(() => document.fullscreenElement?.matches('#player video') && document.fullscreenElement.currentTime > 0);
    assert.equal(await page.locator('#player video').getAttribute('src'),'/media/1');
    await page.evaluate(() => document.exitFullscreen());
    const fallback = new URL(await page.getByRole('link',{name:'选择 VR 画面格式'}).evaluate(a=>a.href));
    assert.equal(fallback.origin, new URL(process.env.VELVET_TEST_ADDRESS).origin);
    assert.equal(fallback.pathname,'/headset.html');
    assert.equal(fallback.search,'?id=1');
    await page.evaluate(()=>{ window.originalVideo=document.querySelector('#player video'); HTMLVideoElement.prototype.requestFullscreen = () => Promise.reject(new Error('disabled')); });
    await page.getByRole('button',{name:'VR 全屏播放'}).click();
    await page.getByText('请点视频控件右下角的全屏按钮进入 VR 播放器。').waitFor();
    await page.waitForFunction(()=>document.querySelector('#player video[controls]')?.currentTime > 0);
    assert.ok(await page.evaluate(()=>window.originalVideo===document.querySelector('#player video')));
    assert.equal(playerTickets,beforeHeadset);
    await page.getByRole('button',{name:'网页小窗',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.floatingPlayer video')?.currentTime>0&&!document.getElementById('catalog').hidden);
    await page.getByRole('button',{name:'还原',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#player video')?.currentTime>0&&!document.getElementById('detail').hidden);
    const vrPage = await page.context().newPage();
    await vrPage.goto(fallback.href);
    assert.equal(await vrPage.locator('#format').inputValue(),'0');
    await vrPage.getByRole('button',{name:'全屏播放'}).click();
    await vrPage.waitForFunction(()=>document.querySelector('video').currentTime > 0);
    // Supply only headset pose/session events; Edge decodes the actual sample and renders both eyes with WebGL.
    await vrPage.addInitScript(() => {
      const matrix = Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
      const eyes = ['left','right'].map(eye=>({eye,projectionMatrix:matrix,transform:{matrix}}));
      class Session extends EventTarget {
        updateRenderState() {}
        async requestReferenceSpace() {return {};}
        requestAnimationFrame(callback) {
          return requestAnimationFrame(t=>{
            for (const view of eyes) {
              const pose = matrix.slice();
              if (window.fixtureFacingBack) {
                pose[0]=pose[10]=-Math.SQRT1_2;
                pose[2]=-Math.SQRT1_2;pose[8]=Math.SQRT1_2;
              }
              view.transform.matrix=pose;
            }
            callback(t,{getViewerPose:()=>({views:eyes})});
          });
        }
        async end() {this.dispatchEvent(new Event('end'));}
      }
      Object.defineProperty(navigator,'xr',{configurable:true,value:{
        isSessionSupported:async()=>true,requestSession:async()=>window.fixtureSession=new Session()
      }});
      WebGLRenderingContext.prototype.makeXRCompatible=async()=>{};
      window.XRWebGLLayer=class {
        constructor(s,gl) {window.fixtureGL=gl;this.framebuffer=null;}
        getViewport(view) {return {x:view.eye==='right'?150:0,y:0,width:150,height:150};}
      };
      const draw=WebGLRenderingContext.prototype.drawArrays;
      WebGLRenderingContext.prototype.drawArrays=function(...args) {
        draw.apply(this,args);
        const rgba=new Uint8Array(4);
        const vp=this.getParameter(this.VIEWPORT);
        this.readPixels(vp[0]+75,75,1,1,this.RGBA,this.UNSIGNED_BYTE,rgba);
        (window.fixtureEyes ||= {})[vp[0]===0?'left':'right']=Array.from(rgba);
      };
    });
    await vrPage.reload();
    await vrPage.locator('#format').selectOption('13');
    await vrPage.evaluate(()=>{document.querySelector('video').loop=true;});
    await vrPage.getByRole('button',{name:'进入 VR',exact:true}).click();
    await vrPage.waitForFunction(()=>window.fixtureEyes?.left?.[0]>170 && window.fixtureEyes?.right?.[2]>170
      && window.fixtureEyes.left[2]<80 && window.fixtureEyes.right[0]<80);
    await vrPage.evaluate(()=>{window.fixtureFacingBack=true;});
    await vrPage.waitForFunction(()=>window.fixtureEyes.left.slice(0,3).every(x=>x<10) && window.fixtureEyes.right.slice(0,3).every(x=>x<10));
    await vrPage.locator('#format').selectOption('5');
    try {
      await vrPage.waitForFunction(()=>window.fixtureEyes.left[0]>160 && window.fixtureEyes.right[2]>160, null, {timeout:5000});
    } catch (error) {
      const result=await vrPage.evaluate(()=>({eyes:window.fixtureEyes,status:document.querySelector('#status').textContent,mode:document.querySelector('#format').value}));
      throw Error('Unexpected 360° projection: '+JSON.stringify(result), {cause:error});
    }
    await vrPage.evaluate(()=>window.fixtureSession.end());
    await vrPage.getByText('已退出 VR，可以继续播放。').waitFor();
    await vrPage.close();
    await page.getByRole('button',{name:'浏览器播放',exact:true}).click();
    await page.evaluate(() => {delete navigator.userAgent;});
    await page.waitForFunction(() => document.querySelector('#player video')?.readyState >= 2);
    assert.equal(await page.locator('#player track').count(),1);
    await page.locator('#viewerAppearance').click();
    await page.locator('#appearanceDialog').getByLabel('液态玻璃',{exact:true}).check();
    // Switching themes replaces the classic close control with the glass footer.
    await page.locator('html[data-material="glass"] #appearanceDialog').getByRole('button',{name:'完成',exact:true}).click();
    await page.locator('#appearanceDialog').waitFor({state:'hidden'});
    const glassPlayer=page.locator('.playbackStage:modal');
    await glassPlayer.waitFor();
    await page.evaluate(()=>{window.viewerTestVideo=document.querySelector('#player video');window.viewerTestVideo.pause()});
    await glassPlayer.getByRole('button',{name:'网页小窗'}).click();
    await page.locator('#items .card').first().waitFor();
    await page.locator('.floatingPlayer').getByRole('button',{name:'还原'}).click();
    await glassPlayer.waitFor();
    assert.ok(await page.evaluate(()=>{const v=document.querySelector('#player video');return v===window.viewerTestVideo&&v.paused&&v.querySelector('track')&&v.getAttribute('src')==='/media/1'}));
    await glassPlayer.getByRole('button',{name:'关闭播放器'}).click();
    await page.getByRole('button',{name:'返回片库'}).click();
    await page.locator('#items .card').waitFor();
    assert.equal(await page.locator('#player video').count(),0);
    // A Windows scrollbar consumes part of the 390 CSS pixel viewport.
    const viewport = await page.evaluate(() => ({
      outer: innerWidth, available: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    assert.equal(viewport.outer,390);
    assert.ok(viewport.content > 0 && viewport.content <= viewport.available, JSON.stringify(viewport));
    await page.getByRole('searchbox').fill('Legacy');
    await page.getByRole('button',{name:'搜索',exact:true}).click();
    await page.locator('#items .card').filter({hasText:'Legacy video'}).click();
    await page.getByRole('button',{name:'用手机播放器'}).click();
    assert.match(await page.getByRole('link',{name:'在 nPlayer 播放'}).getAttribute('href'),/^nplayer-https:/);
    assert.match(await page.getByRole('link',{name:'在 Infuse 播放'}).getAttribute('href'),/^infuse:\/\/x-callback-url\/play\?/);
    await page.getByRole('button',{name:'退出',exact:true}).click();
    await page.getByRole('heading',{name:'登录 Velvet'}).waitFor();
    await local.getByRole('button',{name:'关闭访问'}).click();
    await local.getByRole('button',{name:'启用 HTTPS 访问'}).waitFor();
    await assert.rejects(page.request.get(process.env.VELVET_TEST_ADDRESS));
    console.log('Verified LAN accounts, QR, 390 px playback, subtitle, scoped player links, PICO video fullscreen and manual fallback, WebXR eye projection, Range streaming and logout.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
