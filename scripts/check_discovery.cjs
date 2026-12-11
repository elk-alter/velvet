const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async()=>{
 const browser=await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL||'msedge'});
 try{
  const width=Number(process.env.VELVET_TEST_WIDTH);
  const page=await browser.newPage({viewport:{width,height:844}});
  const base='http://127.0.0.1:'+process.env.VELVET_TEST_PORT;
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(10000);
  async function openDiscovery(){
   const button=page.getByRole('button',{name:'关注与新作',exact:true});
   if(!await button.isVisible())await page.getByRole('button',{name:'切换侧栏',exact:true}).click();
   await button.click();
  }
  await page.goto(base);
  await (page.viewportSize().width <= 750
        ? page.locator('nav.atlasTabs').getByRole('button', {name:'演员',exact:true})
        : page.locator('aside [data-mode="actors"]')).click();
  await page.getByRole('button',{name:'Sample Actor',exact:true}).click();
  await page.getByRole('button',{name:'关注演员',exact:true}).click();
  await page.getByRole('button',{name:'已关注演员',exact:true}).waitFor();
  await page.locator('#grid .movieCard').first().click();
  await page.getByRole('button',{name:'关注系列',exact:true}).click();
  await page.getByRole('button',{name:'已关注系列',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await openDiscovery();
  await page.getByRole('button',{name:'立即刷新'}).click();
  await page.locator('.ds-work').filter({hasText:'DEMO-102'}).waitFor();
  assert.equal(await page.locator('.ds-work').count(),2);
  await page.getByRole('button',{name:'忽略',exact:true}).click();
  await page.getByRole('button',{name:'已忽略 · 1'}).click();
  await page.reload();
  await page.locator('.ds-work').filter({hasText:'DEMO-102'}).waitFor();
  assert.equal(await page.locator('.ds-work').count(),1);
  await page.getByRole('button',{name:'恢复待关注'}).click();
  await page.getByRole('button',{name:'待关注 · 1'}).click();
  await page.locator('.ds-work').filter({hasText:'DEMO-102'}).waitFor();
  await page.getByRole('button',{name:'已入库 · 1'}).click();
  await page.locator('.ds-work').filter({hasText:'DEMO-101'}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.getByRole('button',{name:'打开馆藏详情'}).click();
  await page.getByRole('button',{name:'已关注系列',exact:true}).waitFor();
  await page.getByRole('button',{name:'已关注系列',exact:true}).click();
  await page.getByRole('button',{name:'关注系列',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'已入库 · 1',pressed:true}).waitFor();
  await page.getByText('管理关注（1）',{exact:true}).click();
  await page.locator('[data-sub] summary').click();
  await page.getByRole('button',{name:'取消关注',exact:true}).click();
  await page.getByText('管理关注（0）',{exact:true}).waitFor();
  await page.goto(base+'/?manage=sources');
  await page.getByRole('button',{name:'使用推荐来源'}).click();
  await page.locator('.sourceTable tbody tr').first().waitFor();
  assert.equal(await page.locator('.sourceTable tbody tr').count(),24);
  await page.getByRole('button',{name:'管理站点登录'}).click();
  await page.locator('#nativeSite').selectOption('javdb');
  if(process.platform==='win32')await page.getByRole('button',{name:'登录 JavDB',exact:true}).waitFor();
  await page.goto(base+'/?manage=tasks');
  await page.getByRole('button',{name:'一键补全'}).click();
  await page.getByText(/已开始补全|补全正在进行/).first().waitFor();
  await page.goto(base);
  await page.locator('#grid .movieCard').first().click();
  await page.locator('#filmEditor summary').click();
  await page.getByRole('button',{name:'DEMO-777',exact:true}).click();
  assert.equal(await page.locator('#edit_code').inputValue(),'DEMO-777');
  await page.getByRole('button',{name:'DEMO-101',exact:true}).click();
  assert.equal(await page.locator('#edit_code').inputValue(),'DEMO-101');
  assert.deepEqual(errors,[]);
  console.log('Discovery browser workflow passed at '+width+'px');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
