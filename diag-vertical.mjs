import { chromium } from "playwright-core";
import path from "node:path";
const EDGE = "C://Program Files (x86)//Microsoft//Edge//Application//msedge.exe";
const ROOT = "C:/Users/1/Desktop/PEE4.0.0";
const ctx = await chromium.launchPersistentContext(path.join(ROOT,"tests",".profile-vdiag"), {
  headless: true, viewport: { width: 1440, height: 1000 }, executablePath: EDGE,
  args: ["--use-fake-ui-for-media-stream","--no-sandbox"],
});
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:46800/", { waitUntil:"networkidle" });
await page.waitForTimeout(1000);
const nav = page.getByText("实时检测",{exact:true}).first(); if(await nav.count()) await nav.click();
await page.waitForTimeout(900);
const open = page.getByRole("button",{name:/打开摄像头/}).first();
if(await open.count()){await open.click();await page.waitForTimeout(6000);}
const base = await page.evaluate(()=>{const v=document.querySelector(".live-view video");return {src:v?.srcObject?"SET":"NULL",rs:v?.readyState,vw:v?.videoWidth,vh:v?.videoHeight,paused:v?.paused};});
console.log("BASE:",JSON.stringify(base));
// 逐方向读取 video 状态 + 截图
for (const d of ["landscape-normal","portrait-normal","portrait-inverted","landscape-inverted"]) {
  const b=page.locator(`[data-testid="display-direction-${d}"]`);
  if(await b.count()){await b.click();await page.waitForTimeout(900);}
  const st=await page.evaluate(()=>{
    const v=document.querySelector(".live-view video");
    const cs=getComputedStyle(v);
    return {rs:v.readyState,paused:v.paused,vw:v.videoWidth,vh:v.videoHeight,
      transform:cs.transform,width:cs.width,height:cs.height,
      // 采样 video 中心像素是否非黑（需 canvas，仅判断能否 drawImage 成功）
      drawOK:(()=>{try{const c=document.createElement("canvas");c.width=8;c.height=8;const g=c.getContext("2d");g.drawImage(v,0,0,8,8);const d=g.getImageData(0,0,8,8).data;let s=0;for(let i=0;i<d.length;i+=4)s+=d[i]+d[i+1]+d[i+2];return {sum:s};}catch(e){return {err:String(e)};}})()};
  });
  console.log(d, JSON.stringify(st));
  if(d==="portrait-normal") await page.screenshot({path:path.join(ROOT,"diag-vertical-shot.png"),fullPage:false});
}
await ctx.close();
