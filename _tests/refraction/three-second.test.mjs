import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { calculator, date, ductPath, flat, module, place } from './duct-air.mjs';
import { readFileSync } from 'node:fs';
const core = await import('../../assets/js/core/ROYZmanim.js');
const pool = await import('../../assets/js/astro/visible-horizon-client.js');
const {default: Client} = await import('../../assets/js/astro/visible-sunrise-client.js');
const {createVisibleSunriseEngine} = await import('../../assets/js/astro/visible-sunrise-worker.js');
const {loadVisibleSunriseStore} = await import('../../assets/js/core/visible-sunrise-store.js');
const rule = () => import('../../assets/js/astro/sunrise-rule.js');
const geo = place(1.8), raw = {averageIfHeld:false};
const time = (c, opts={}, angle=0) => c.getVisibleSunrise(date,geo,flat(angle),opts);
test('held first ray recovers before monthly fallback, including full limb',()=>{
 for(const limb of ['any','full']){
  const c=calculator(3), avg=c.getAverageSunrise(date,geo,flat(0),{limb});
  const t=time(c,{limb});
  assert.ok(Number.isFinite(t) && t!==avg);
  assert.equal(c.getSunrises(date,geo,flat(0),{limb}).visible,t);
 }
});
test('unreadable chain uses average exactly and work failures escape',async()=>{
 const {sunriseRule}=await rule();
 const run=(read)=>{
  const g=sunriseRule({path:ductPath(3)},false);
  let s=g.next();
  while(!s.done)s=g.next(s.value.average?{ms:1234}:read());
  return s.value;
 };
 assert.equal(run(()=>({held:true,ms:NaN})),1234);
 let n=0;
 assert.throws(()=>run(()=>{if(n++)throw new module.RayWorkError();return {ms:1000}}),module.RayWorkError);
 assert.ok(Number.isNaN(run(()=>({ms:NaN}))));
});
test('calm within 10 ms, other events and non-forecast air unchanged',()=>{
 const c=calculator(0);
 assert.ok(Math.abs(time(c)-time(c,raw))<=10);
 const listed=c.getSunrises(date,geo), sunset=c.getSunsets(date,geo,flat(0,215));
 time(c);
 assert.deepEqual(c.getSunrises(date,geo),listed);
 assert.deepEqual(c.getSunsets(date,geo,flat(0,215)),sunset);
 for(const spec of [null,{temperatureC:10,source:'normals'},{path:ductPath(1),source:'climatology-ncep'}]){
  c.setAtmosphereProvider(()=>spec);assert.equal(time(c),time(c,raw));
 }
});
test('duct transition reduces the largest old step by at least an order of magnitude',()=>{
 // Regression ratio on this synthetic sweep only, no bound on arbitrary forecasts.
 const old=[],next=[];
 for(let i=0;i<=40;i++){
  const c=calculator(2.4+i*.02), p=time(c,raw);
  old.push(Number.isFinite(p)?p:c.getAverageSunrise(date,geo,flat(0)));next.push(time(c));
 }
 const jump=a=>Math.max(...a.slice(1).map((t,i)=>Math.abs(t-a[i])));
 assert.ok(jump(next)<jump(old)/10,JSON.stringify([jump(old),jump(next)]));
});
test('locked height geometry, average winner and forecast fallback', async()=>{
 const {low,weight,sunriseRule}=await rule();
 for(const e of [1.8,10,50,200,500])for(const a of [-.15,0,.5]){
  const m=a<0?Math.max(2,e-7400000*(a*Math.PI/180)**2/2):e;
  assert.equal(low(e,a),m);
  assert.ok(Math.abs(weight(m+1e-8)-weight(m-1e-8))<1e-8);
 }
 assert.equal(weight(1.8),0);assert.equal(weight(200),.72475);
 for(const avg of [NaN,1000]){
  const g=sunriseRule({path:ductPath(3)},true);
  let s=g.next(),seen=false;
  while(!s.done){
   if(s.value.spec?.path[0].levels.some(l=>l.h===40))seen=true;
   s=g.next(s.value.average?{ms:avg,eye:10,angle:0}:{ms:2000,eye:40,angle:0});
  }
  assert.equal(seen,!Number.isFinite(avg));
 }
});
test('water unchanged and locked anchor snaps retained',async()=>{
 const {sunriseRule}=await rule();
 const path=ductPath(2.7);path[1].water=true;
 for(const eye of [23.99999,24.00001]){
  let inserted=false,g=sunriseRule({path},true),s=g.next();
  while(!s.done){
   if(s.value.spec){
    assert.deepEqual(s.value.spec.path[1],path[1]);
    if(s.value.spec.path[0].levels.some(l=>l.h===eye))inserted=true;
   }
   s=g.next({ms:1000,eye,angle:0});
  }
  assert.equal(inserted,eye<24);
 }
});
test('different eye heights cannot reuse stored sunrises even with a shared area id',async()=>{
 await loadVisibleSunriseStore();
 const cfg=e=>({horizon:{id:'same',points:[{height:e,ground:0}]}});
 const a=cfg(10),b=cfg(50);
 for(const c of [a,b])core.persistVisibleSunrises(c,geo,'same-weather');
 core.setCachedVisibleSunrise(a,date,1234);
 assert.equal(core.takeStoredVisibleSunrise(b,date),false);
 assert.match(readFileSync('assets/js/core/ROYZmanim.js','utf8'),/held1\|w3/);
});
test('a stored sunrise outlives a change of the terrain at the same eye height',async()=>{
 await loadVisibleSunriseStore();
 // heights less grounds come out as 1.7999999999999545 and 1.8000000000000682: the same eye
 const cfg=(id,...grounds)=>({horizon:{id,points:grounds.map(ground=>({height:Number((ground+1.8).toFixed(1)),ground}))}});
 const before=cfg('before',859.5,8.7), after=cfg('after',8.7), high={horizon:{id:'high',points:[{height:58.7,ground:8.7}]}};
 core.setCachedVisibleSunrise(before,date,4321);
 for(const [c,want] of [[after,4321],[high,NaN]]){
  c.deferVisibleSunrise=()=>{};core.seedVisiblePlaceholders(c,before);
  const got=core.ZemanimMathBase.prototype.getVisibleSunriseEpochMs.call({config:c,coreZC:{getDate:()=>date},estimateVisibleSunriseEpochMs:()=>NaN});
  assert.equal(got,want);
 }
});
test('one and several worker shares combine whole-place readings exactly',async()=>{
 await loadVisibleSunriseStore();
 const horizon={mode:'vantage',fullHorizons:true,points:[0,.2].map((e,i)=>({lat:45+i*.001,lon:12,height:50,ground:0,sunset:[],sunrise:Array.from({length:200},(_,j)=>({azimuthDeg:100+j/5,elevationDeg:e}))}))};
 const provider=()=>({path:ductPath(3),key:'synthetic'});
 const c=calculator(3);c.setAtmosphereProvider(provider);
 const expected=c.getVisibleSunrise(date,geo,horizon,{inversionCorrection:true});
 assert.ok(Number.isFinite(expected));
 for(const count of [1,2]){
  let calls=0;
  pool.setWorkerFactory(()=>{
   const engine=createVisibleSunriseEngine(),on={};
   return {terminate(){},addEventListener(t,f){on[t]=f},postMessage(m){
    if(m.type==='init')engine.init(m);
    if(m.type==='compute'){calls++;const result=engine.compute(structuredClone(m));
     queueMicrotask(()=>on.message({data:{job:'sunrise',slot:m.slot,...result}}));}
   }};
  },count);
  const config={horizon,atmosphereProvider:provider};
  const done=Promise.withResolvers(),client=new Client(done.resolve,()=>done.reject(Error('lost')));
  try{
   client.configure(config,geo);client.request(date);await done.promise;
   assert.equal(core.ZemanimMathBase.prototype.getVisibleSunriseEpochMs.call({config,coreZC:{getDate:()=>date}}),expected);
   assert.ok(calls>count,'multiple readings');
  }finally{client.terminate()}
 }
});

test('plain relative eye controls anchoring independently of absolute observer height',()=>{
 const c=calculator(2.7);
 for(const eye of [1.8,10,50,200,500])for(const angle of [-.15,0,.5]){
  const opts={observerHeightM:eye,eyeAboveGroundM:eye};
  const t=time(c,opts,angle);
  assert.ok(Number.isFinite(t));
  if(eye===1.8)assert.equal(t,time(c,{observerHeightM:eye},angle));
 }
 const high={observerHeightM:40};
 assert.notEqual(time(c,{...high,eyeAboveGroundM:40}),time(c,high));
});
test('only sharp held readings pass weight and the final finite reading takes the remainder',async()=>{
 const {sunriseRule}=await rule();
 const path=ductPath(3).map(c=>({...c,levels:c.levels.slice(0,4)}));
 const g=sunriseRule({path},false);
 g.next();
 // Three seconds disagreement takes half. A held next reading passes its entire share on.
 g.next({ms:1000});g.next({ms:4000});g.next({ms:NaN,held:true});
 assert.deepEqual(g.next({ms:7000}),{done:true,value:4000});
});
