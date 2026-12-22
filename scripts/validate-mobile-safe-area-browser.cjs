// Disposable layout-only Chromium checks. No TaskPoints runtime or storage.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright-core');
const root = path.join(__dirname, '..');
const policy = fs.readFileSync(path.join(root, 'mobile_safe_area.css'), 'utf8');
const shared = fs.readFileSync(path.join(root, 'styles.css'), 'utf8').replace(/^@import[^;]*;/, '');
const fixture = (css, sharedCss = '') => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${css}\n${sharedCss}\nbody{margin:0} #settingsContentRoot{padding-top:44px} .gold-shell{padding-top:76px} main{padding-top:22px} #todayScoreIsland,[data-scroll-top]{position:fixed;top:12px;right:12px}</style><body><div id="settingsContentRoot" class="mx-auto"><button id="settings">Export</button></div><main><a id="preview" href="#">Gold Ledger</a></main><div class="gold-shell"><button>Gold Ledger</button></div><div class="audit-page-frame mx-auto"><button>Audit</button></div><div id="todayScoreIsland" style="top:12px">Today</div><button data-scroll-top style="right:90px">Top</button></body>`;
// Chromium running in CI is not an installed iOS PWA. Emulate the installed
// media condition only; all actual layout selectors, touch and size queries,
// and CSS values run unchanged in the browser with a zero native safe inset.
const installedPolicy = policy.replace(/\(display-mode: (?:standalone|fullscreen)\)/g, '(min-width: 1px)');
async function main(){
 const browser = await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox']});
 try {
  for(const [width,height,installed,expected] of [[390,844,false,69],[390,844,true,69],[844,390,true,34],[1440,900,true,44]]){
   const page = await browser.newPage({viewport:{width,height},isMobile:width<1024,hasTouch:installed&&width<1024});
   await page.setContent(fixture(installed?installedPolicy:policy,shared));
   const measure = () => page.evaluate(()=>({settings:parseFloat(getComputedStyle(document.querySelector('#settingsContentRoot')).paddingTop),preview:parseFloat(getComputedStyle(document.querySelector('main')).paddingTop),gold:parseFloat(getComputedStyle(document.querySelector('.gold-shell')).paddingTop),audit:parseFloat(getComputedStyle(document.querySelector('.audit-page-frame')).paddingTop),island:document.querySelector('#todayScoreIsland').getBoundingClientRect().top,top:document.querySelector('[data-scroll-top]').getBoundingClientRect().top}));
   const result=await measure();
   assert.equal(result.settings,expected,JSON.stringify(result));
   if(width<1024){
    const floor=width<height?59:24;
    assert.equal(result.preview,floor+12);
    assert.equal(result.gold,Math.max(76,floor+16));
    assert.equal(result.audit,Math.max(64,floor+14));
    assert.ok(result.island>=floor&&result.top>=floor);
    await page.evaluate(()=>{window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('resize'));});
    assert.deepEqual(await measure(),result);
   } else {
    assert.equal(result.preview,22);
    assert.equal(result.island,12);
   }
   await page.close();
  }
  console.log('PASS: mobile safe-area floor without standalone/touch reports, landscape, desktop layout, fixed controls, lifecycle return');
 } finally {await browser.close();}
}
main().catch(error=>{console.error(String(error?.stack||error).slice(0,1500));process.exitCode=1;});
