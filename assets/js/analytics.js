// Chekash Web · Analytics sin cookies (cero PII, < 4 KB)
(()=>{'use strict';
const U='https://lypoawcwjqnfbblnedqj.supabase.co/rest/v1/rpc/track_web_event',K='sb_publishable_vKofBJh_1JNf3ecTTD0QZA_1BJjV7PJ';
const B=/bot|crawl|spider|slurp|headless|lighthouse|pagespeed|phantom|selenium|puppeteer|playwright|facebookexternalhit|bingpreview|ahrefs|semrush|yandex|baidu|curl|wget|python|scrapy|^whatsapp\//i;
const ua=navigator.userAgent||'',L=location,D=document,lo=s=>String(s||'').trim().toLowerCase();
if(lo(L.pathname||'/').startsWith('/admin')||navigator.webdriver||B.test(ua))return;
const ss=(k,v)=>{try{return v===undefined?sessionStorage.getItem(k):sessionStorage.setItem(k,v);}catch{return null;}};
const off=()=>{try{return localStorage.getItem('chk_no_track')==='1';}catch{return false;}};
const uid=()=>crypto.randomUUID?crypto.randomUUID():([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
const sid=ss('chk_sid')||(()=>{const i=uid();ss('chk_sid',i);return i;})();
const cl=(v,n)=>v?lo(v).slice(0,n):null,jp=s=>{try{return JSON.parse(s||'{}')||{};}catch{return{};}},js=JSON.stringify;
const A=(()=>{
const a=jp(ss('chk_attr')),q=new URLSearchParams(L.search);let r=a.r||null;
if(!r&&D.referrer){try{const h=lo(new URL(D.referrer).hostname).replace(/^www\./,''),o=lo(L.hostname).replace(/^www\./,'');if(h&&h!==o&&h!=='chekash.com')r=h.slice(0,80);}catch{}}
const n={s:a.s||cl(q.get('utm_source'),64),m:a.m||cl(q.get('utm_medium'),64),c:a.c||cl(q.get('utm_campaign'),64),r};
ss('chk_attr',js(n));return n;
})();
const dev=/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)?'tablet':(/mobi|iphone|ipod|android/i.test(ua)||innerWidth<768)?'mobile':'desktop';
const path=((L.pathname||'/').replace(/\/index\.html$/i,'/').replace(/^([^/])/,'/$1')).slice(0,80);
const once=k=>{if(!k)return true;const m=jp(ss('chk_sent'));if(m[k])return false;m[k]=1;ss('chk_sent',js(m));return true;};
const enc=encodeURIComponent,GP='play.google.com/store/apps/details',cs=(e,s)=>e.closest(s);
const patch=a=>{if(!A.s||!a?.href)return;try{const u=new URL(a.href);if(u.hostname!=='play.google.com')return;const p=[`utm_source=${enc(A.s)}`,`utm_medium=${enc(A.m||'web')}`];if(A.c)p.push(`utm_campaign=${enc(A.c)}`);u.searchParams.set('referrer',p.join('&'));a.href=u.toString();}catch{}};
if(A.s)D.querySelectorAll(`a[href*="${GP}"]`).forEach(patch);
const track=(ev,meta={},dk=null)=>{
if(off()||(dk&&!once(dk)))return;
try{fetch(U,{method:'POST',keepalive:true,headers:{apikey:K,'Content-Type':'application/json'},body:js({p_session_id:sid,p_event_name:ev,p_path:path,p_utm_source:A.s,p_utm_medium:A.m,p_utm_campaign:A.c,p_referrer_host:A.r,p_device_type:dev,p_meta:meta&&typeof meta==='object'?meta:{}})}).catch(()=>{});}catch{}
};
window.chkTrack=track;
track('page_view',{},`pv:${path}`);
const pm=m=>track('payment_method_selected',{method:m},`ms:${m}`),PM='pago_movil',BN='binance_pay';
const SL=[['[data-hero-cta]','hero'],['.hero-qr-strip','qr'],['[data-mob-bar]','mob'],['.closing','closing'],['.plan-free','plan'],['.site-footer','footer']];
D.addEventListener('click',e=>{
const t=e.target;if(!t?.closest)return;
const a=cs(t,'a[href]');
if(a){
const h=a.getAttribute('href')||'';
if(h.includes(GP)){patch(a);const s=SL.find(([q])=>cs(a,q));return track('cta_playstore_click',{slot:s?s[1]:'nav'},'ps');}
if(!path.startsWith('/premium')&&/(^|\/)premium(\/|$|\?)/i.test(h))return track('cta_premium_click',{plan:h.includes('monthly')?'mensual_30':h.includes('yearly')?'anual_365':'none'},'pm');
}
const pb=cs(t,'[data-plan-select]');
if(pb){const p=pb.dataset.planSelect==='monthly'?'mensual_30':'anual_365';return track('plan_selected',{plan:p},`plan:${p}`);}
const m=cs(t,'#tab-pm,#tab-binance,#panel-pm .copy-btn,#panel-binance .copy-btn');
if(m)pm(m.id==='tab-binance'||cs(m,'#panel-binance')?BN:PM);
},true);
D.addEventListener('focusin',e=>{const t=e.target;if(!t?.closest)return;if(cs(t,'#form-pm'))pm(PM);else if(cs(t,'#form-binance'))pm(BN);});
})();
