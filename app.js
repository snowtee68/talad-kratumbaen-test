(() => {
  'use strict';
  console.info('Talad Krathumbaen Main v0.5.22.133 Usage Optimization loaded');

  const cfg = window.APP_CONFIG || {};
  const configured = Boolean(
    cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes('PASTE_') &&
    cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.includes('PASTE_')
  );
  // R8.2: keep one shared Supabase client so Order + Rider Realtime reuse the same socket.
  // No subscription, polling, Push/FCM, Order, Delivery, or auth flow is changed here.
  const db = configured ? (
    window.MARKET_SUPABASE_CLIENT ||
    supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  ) : null;
  if(db&&!window.MARKET_SUPABASE_CLIENT)window.MARKET_SUPABASE_CLIENT=db;
  const DEMO = [{id:'demo',name:'Snowtee ตลาดกระทุ่มแบน',description:'เครื่องดื่ม ไอศกรีมซอฟต์เสิร์ฟ และเบเกอรี่ บรรยากาศริมคลอง',category:{name:'เครื่องดื่ม'},address:'ตลาดกระทุ่มแบน จังหวัดสมุทรสาคร',phone:'0642211876',facebook:'https://facebook.com/snowtee68',line:'snowtee68',latitude:13.6549,longitude:100.2639,status:'approved',featured:true,cover_url:null}];

  const ANALYTICS_EVENTS=new Set(['page_view','shop_view','navigate_click','phone_click','order_click','order_lineman_click','order_grab_click','order_shopee_click']);
  let analyticsPeriod='7d';
  function analyticsSessionId(){
    const key='talad_analytics_session_v1';
    try{
      let item=JSON.parse(localStorage.getItem(key)||'null');
      const now=Date.now();
      if(!item?.id||!item?.created||now-item.created>24*60*60*1000){item={id:crypto.randomUUID(),created:now};localStorage.setItem(key,JSON.stringify(item));}
      return item.id;
    }catch(_){return 'session-'+Math.random().toString(36).slice(2)+Date.now().toString(36);}
  }
  async function trackAnalytics(eventType,shopId=null){
    if(!db||!ANALYTICS_EVENTS.has(eventType))return;
    try{await db.rpc('track_market_event',{p_event_type:eventType,p_shop_id:shopId||null,p_session_id:analyticsSessionId()});}
    catch(err){console.debug('Analytics skipped',err?.message||err);}
  }
  function analyticsMetricLabel(type){return ({page_view:'เปิดเว็บ',shop_view:'เปิดดูร้าน',navigate_click:'กดนำทาง',phone_click:'กดโทร',order_click:'คลิกช่องทางสั่งซื้อ',order_lineman_click:'LINE MAN',order_grab_click:'Grab',order_shopee_click:'ShopeeFood'})[type]||type;}
  let globalDeliveryEnabled=true;
  async function loadGlobalDeliverySetting(){
    if(!db)return true;
    try{
      const {data,error}=await db.rpc('market_get_system_settings');
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      globalDeliveryEnabled=row?.delivery_enabled!==false;
      return globalDeliveryEnabled;
    }catch(err){
      console.warn('Global delivery setting:',err?.message||err);
      return true;
    }
  }
  async function loadDeliverySystemAdmin(){
    if(!db||profile?.role!=='admin')return;
    const enabled=await loadGlobalDeliverySetting();
    const form=$('deliverySystemForm'),status=$('deliverySystemAdminStatus');
    if(form?.elements?.delivery_enabled)form.elements.delivery_enabled.checked=enabled;
    if(status)status.textContent=enabled?'🟢 Delivery เปิดทั้งระบบ':'⚪ Delivery ปิด — รับเองเท่านั้น';
  }
  async function saveDeliverySystemSetting(ev){
    ev.preventDefault();
    if(!db||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    const enabled=Boolean(ev.currentTarget?.elements?.delivery_enabled?.checked);
    const msg=enabled?'เปิดระบบ Delivery ทั้งระบบใช่หรือไม่?':'ปิด Delivery สำหรับออเดอร์ใหม่ทั้งหมด และให้ลูกค้าเลือกรับเองที่ร้านเท่านั้นใช่หรือไม่?';
    if(!confirm(msg))return;
    try{
      const {data,error}=await db.rpc('market_admin_set_delivery_enabled',{p_enabled:enabled});
      if(error)throw error;
      globalDeliveryEnabled=data!==false;
      await loadDeliverySystemAdmin();
      showNotice(globalDeliveryEnabled?'เปิดระบบ Delivery แล้ว':'ปิดระบบ Delivery แล้ว — ออเดอร์ใหม่จะเป็นรับเองเท่านั้น');
    }catch(err){
      alert('บันทึกการตั้งค่า Delivery ไม่สำเร็จ: '+(err?.message||err));
    }
  }



  let myRiderApplication=null;
  let myRiderOnline=false;

  function riderApplicationStatusText(status){
    return ({pending:'⏳ รอตรวจสอบ',approved:'✅ อนุมัติแล้ว',rejected:'❌ ไม่ผ่านการอนุมัติ'})[status]||'ยังไม่ได้สมัคร';
  }

  async function loadMyRiderApplication(){
    myRiderApplication=null;
    myRiderOnline=false;
    if(!db||!session){
      updateRiderJoinButton();
      return null;
    }
    try{
      const {data,error}=await db.rpc('market_my_rider_application');
      if(error)throw error;
      myRiderApplication=data&&typeof data==='object'&&!Array.isArray(data)&&data.status?data:null;
      if(myRiderApplication?.status==='approved'){
        const {data:riderProfile,error:profileError}=await db.rpc('market_ensure_my_rider_profile');
        if(profileError)console.warn('rider availability sync skipped',profileError);
        else myRiderOnline=riderProfile?.online===true;
      }
    }catch(err){
      console.warn('load rider application skipped',err);
    }
    updateRiderJoinButton();
    return myRiderApplication;
  }

  // KTB-RIDER-CODE-PATCH-V2: optional, read-only identity display. No delivery logic changes.
  async function ktbShowMyRiderCode(){
    if(!db||!session||myRiderApplication?.status!=='approved')return;
    const summary=$('riderApprovedProfileSummary');
    if(!summary)return;
    try{
      const {data,error}=await db.rpc('ktb_my_rider_code');
      if(error)throw error;
      if(data&&myRiderApplication?.status==='approved'){
        summary.querySelector('[data-ktb-rider-code]')?.remove();
        summary.insertAdjacentHTML('afterbegin',`<div data-ktb-rider-code><span>รหัสประจำตัว Rider</span><b>${esc(data)}</b></div>`);
      }
    }catch(err){console.warn('Rider code display unavailable:',err?.message||err);}
  }

  async function ktbLoadAdminCodes(){
    const result=new Map();
    if(!db||profile?.role!=='admin')return result;
    try{
      const {data,error}=await db.rpc('ktb_admin_rider_codes');
      if(error)throw error;
      (Array.isArray(data)?data:[]).forEach(r=>{
        if(r.user_id&&r.rider_code)result.set(String(r.user_id),String(r.rider_code));
      });
    }catch(err){console.warn('Admin Rider code lookup unavailable:',err?.message||err);}
    return result;
  }

  function updateRiderJoinButton(){
    const btn=$('riderJoinBtn'),label=$('riderJoinLabel');
    if(!btn||!label)return;
    const st=myRiderApplication?.status;
    label.textContent=st==='approved'?'งาน Rider':st==='pending'?'รอตรวจสอบใบสมัคร Rider':st==='rejected'?'สมัครเป็น Rider โครงการ':'สมัครเป็น Rider โครงการ';
    btn.title=st==='approved'?'บัญชี Rider ของฉัน':st==='pending'?'ดูสถานะคำขอสมัครเป็น Rider':'สมัครเป็น Rider ส่งของ';
  }

  function renderRiderAvailability(){
    const card=$('riderAvailabilityCard'),btn=$('riderAvailabilityBtn');
    const status=$('riderAvailabilityStatus'),help=$('riderAvailabilityHelp');
    if(!card||!btn)return;
    card.classList.toggle('online',myRiderOnline);
    card.classList.toggle('offline',!myRiderOnline);
    btn.classList.toggle('online',myRiderOnline);
    btn.classList.toggle('offline',!myRiderOnline);
    btn.textContent=myRiderOnline?'⏸️ พักรับงาน':'🟢 เปิดรับงาน';
    if(status)status.textContent=myRiderOnline?'สถานะ: พร้อมรับงาน':'สถานะ: พักรับงาน';
    if(help)help.textContent=myRiderOnline
      ?'ระบบจะแจ้งเตือนเมื่อมีงานใหม่ กดพักรับงานเมื่อต้องการหยุดรับงาน'
      :'เมื่อพักรับงาน ระบบจะไม่ส่ง Push หรือเสียงแจ้งงานใหม่ให้บัญชีนี้';
  }

  async function toggleMainRiderAvailability(){
    if(!session||myRiderApplication?.status!=='approved')return alert('บัญชี Rider ต้องได้รับการอนุมัติก่อน');
    const btn=$('riderAvailabilityBtn');
    const next=!myRiderOnline;
    if(btn)btn.disabled=true;
    try{
      const {error}=await db.rpc('market_set_my_rider_online',{p_online:next});
      if(error)throw error;
      myRiderOnline=next;
      renderRiderAvailability();
      if(myRiderOnline)startRiderJobRealtime(); else stopRiderJobRealtime();
      showNotice(myRiderOnline?'🟢 เปิดรับงานแล้ว ระบบจะแจ้งเมื่อมีงานใหม่':'⏸️ พักรับงานแล้ว ระบบจะหยุดแจ้งงานใหม่');
    }catch(err){
      alert('เปลี่ยนสถานะรับงานไม่สำเร็จ: '+(err?.message||err));
    }finally{
      if(btn)btn.disabled=false;
    }
  }

  // KTB_RIDER_FULL_NAME_20261207: display name for Rider = real first and last name.
  // Format checks cannot prove legal identity; Admin still checks documents.
  function normalizeRiderFullName(value){
    const name=String(value||'').trim().replace(/\s+/gu,' ');
    if(name.length<3||name.length>120)return null;
    const parts=name.split(' ');
    if(parts.length<2)return null;
    const namePart=/^[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u;
    return parts.every(part=>namePart.test(part))?name:null;
  }

  function fillRiderApplicationModal(){
    const form=$('riderApplyForm'),status=$('riderApplyStatusBox'),approved=$('riderApprovedBox'),title=$('riderApplyTitle'),preInfo=$('riderPreApplyInfo'),lineGuide=$('riderLineJoinGuide');
    if(!form)return;
    const a=myRiderApplication;
    form.dataset.mode='apply';
    form.classList.add('hidden');
    preInfo?.classList.remove('hidden');
    approved?.classList.add('hidden');
    lineGuide?.classList.remove('hidden');

    if(a){
      form.elements.rider_name.value=a.display_name||currentDisplayName()||'';
      form.elements.rider_phone.value=a.phone||'';
      if(form.elements.service_area_consent)form.elements.service_area_consent.checked=Boolean(a.service_area);
      form.elements.vehicle_plate.value=a.vehicle_plate||'';
      if(status)status.innerHTML=`สถานะปัจจุบัน: <b>${riderApplicationStatusText(a.status)}</b>${a.admin_note?`<br><small>หมายเหตุ: ${esc(a.admin_note)}</small>`:''}`;

      if(a.status==='pending'){
        preInfo?.classList.add('hidden');
        form.classList.remove('hidden');
        if(title)title.textContent='⏳ คำขอสมัครเป็น Rider';
        [...form.elements].forEach(el=>el.disabled=true);
        form.querySelector('button[type=submit]').textContent='รอ Admin ตรวจสอบ';
      }else if(a.status==='approved'){
        lineGuide?.classList.add('hidden');
        preInfo?.classList.add('hidden');
        if(title)title.textContent='🛵 งาน Rider';
        form.classList.add('hidden');
        approved?.classList.remove('hidden');
        const summary=$('riderApprovedProfileSummary');
        if(summary)summary.innerHTML=`
          <div><span>ชื่อ–นามสกุลจริง</span><b>${esc(a.display_name||'-')}</b></div>
          <div><span>เบอร์โทร</span><b>${esc(a.phone||'-')}</b></div>
          <div><span>ทะเบียนรถ</span><b>${esc(a.vehicle_plate||'-')}</b></div>
        `;
        void ktbShowMyRiderCode();
        renderRiderAvailability();
        // R16.1: local sound test controls for approved Rider. No job/order/push is created.
        if(approved&&!approved.querySelector('#riderNativeAudioTestBox')){
          const testBox=document.createElement('div');
          testBox.id='riderNativeAudioTestBox';
          testBox.className='payment-card';
          testBox.style.marginTop='12px';
          testBox.innerHTML=`<b>🔊 ทดสอบเสียงแจ้งเตือน Rider</b><div class="muted" style="margin-top:4px">ทดสอบเฉพาะเครื่องนี้ ไม่สร้างงาน Rider และไม่ส่งแจ้งเตือนไปหาคนอื่น</div><div class="actions" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" id="testRiderNativeAudioBtn" class="primary">🔊 ทดสอบเสียงงาน Rider</button><button type="button" id="stopRiderNativeAudioBtn" class="secondary">⏹ หยุดเสียง</button></div>`;
          approved.prepend(testBox);
        }
        showMainRiderPage('current');
        loadRiderJobInbox();
        if(myRiderOnline)startRiderJobRealtime(); else stopRiderJobRealtime();
      }else{
        if(title)title.textContent='🛵 สมัครเป็น Rider โครงการ';
        [...form.elements].forEach(el=>el.disabled=false);
        form.querySelector('button[type=submit]').textContent='ส่งใบสมัครเป็น Rider';
      }
    }else{
      if(title)title.textContent='🛵 สมัครเป็น Rider โครงการ';
      if(status)status.textContent='โปรดอ่านรายละเอียดให้ครบก่อนเปิดแบบฟอร์มสมัคร';
      [...form.elements].forEach(el=>el.disabled=false);
      form.reset();
      form.elements.rider_name.value=normalizeRiderFullName(currentDisplayName())||'';
      form.querySelector('button[type=submit]').textContent='ส่งใบสมัครเป็น Rider';
    }
  }


  let riderJobsRealtimeChannel=null;
  let riderAlertAudioArmed=false;
  let riderWaitingJobIds=new Set();
  let riderWaitingJobsBaseline=false;
  let riderSoundRepeatTimer=null;
  let riderWaitingJobPollTimer=null;
  let mainRiderHistoryRows=[];
  let mainRiderHistoryFilter='completed';
  const RIDER_WAITING_SEEN_KEY='market_rider_waiting_seen_v1';

  function showMainRiderPage(page){
    const history=page==='history';
    $('mainRiderCurrentPage')?.classList.toggle('hidden',history);
    $('mainRiderHistoryPage')?.classList.toggle('hidden',!history);
    $('mainRiderCurrentTab')?.classList.toggle('active',!history);
    $('mainRiderHistoryTab')?.classList.toggle('active',history);
    if(history)loadMainRiderHistory();
  }

  function mainRiderHistoryTime(job){return job.completed_at||job.cancelled_at||job.updated_at||job.created_at}
  function mainRiderSameDay(value,date){const d=new Date(value);return d.getFullYear()===date.getFullYear()&&d.getMonth()===date.getMonth()&&d.getDate()===date.getDate()}
  function mainRiderIncome(rows,predicate){return rows.filter(j=>j.status==='completed'&&predicate(j)).reduce((sum,j)=>sum+Number(j.delivery_fee||0),0)}

  async function loadMainRiderHistory(){
    const box=$('mainRiderHistoryList');
    if(!db||!session||myRiderApplication?.status!=='approved'){
      if(box)box.innerHTML='<p class="muted">บัญชีนี้ยังไม่ได้รับสิทธิ์เป็น Rider</p>';
      return;
    }
    if(box)box.innerHTML='<p class="muted">กำลังโหลดประวัติ...</p>';
    try{
      const {data,error}=await db.rpc('market_my_rider_job_history');
      if(error)throw error;
      const rows=Array.isArray(data)?data:(data?.jobs||[]);
      mainRiderHistoryRows=rows.sort((a,b)=>new Date(mainRiderHistoryTime(b))-new Date(mainRiderHistoryTime(a)));
      renderMainRiderHistory();
    }catch(err){
      if(box)box.innerHTML=`<p class="muted">โหลดประวัติไม่สำเร็จ: ${esc(err?.message||err)}</p>`;
    }
  }

  function renderMainRiderHistory(){
    const now=new Date(),todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate()),sevenStart=new Date(todayStart);sevenStart.setDate(sevenStart.getDate()-6);
    const monthStart=new Date(now.getFullYear(),now.getMonth(),1),completed=mainRiderHistoryRows.filter(j=>j.status==='completed');
    const today=mainRiderIncome(completed,j=>mainRiderSameDay(mainRiderHistoryTime(j),now));
    const seven=mainRiderIncome(completed,j=>new Date(mainRiderHistoryTime(j))>=sevenStart);
    const month=mainRiderIncome(completed,j=>new Date(mainRiderHistoryTime(j))>=monthStart);
    const summary=$('mainRiderIncomeSummary');
    if(summary)summary.innerHTML=`
      <article><small>รายได้วันนี้</small><strong>${today.toLocaleString('th-TH')} บาท</strong></article>
      <article><small>รายได้ 7 วัน</small><strong>${seven.toLocaleString('th-TH')} บาท</strong></article>
      <article><small>รายได้เดือนนี้</small><strong>${month.toLocaleString('th-TH')} บาท</strong></article>
      <article><small>งานสำเร็จในประวัติ</small><strong>${completed.length} งาน</strong></article>`;
    document.querySelectorAll('[data-main-rider-history-filter]').forEach(btn=>btn.classList.toggle('active',btn.dataset.mainRiderHistoryFilter===mainRiderHistoryFilter));
    const rows=mainRiderHistoryRows.filter(j=>j.status===mainRiderHistoryFilter),box=$('mainRiderHistoryList');
    if(box)box.innerHTML=rows.length?rows.map(mainRiderHistoryCard).join(''):`<div class="rider-job-empty">ยังไม่มี${mainRiderHistoryFilter==='completed'?'งานสำเร็จ':'งานยกเลิก'}</div>`;
  }

  function mainRiderHistoryCard(job){
    const done=job.status==='completed',ref=String(job.group_id||job.id||'').replace(/-/g,'').slice(0,8).toUpperCase();
    const fee=Number(job.delivery_fee||0),km=Number(job.distance_km||0),when=mainRiderHistoryTime(job);
    return `<article class="rider-job-card main-rider-history-card"><div class="rider-job-card-head"><div><b>เลขอ้างอิง #${esc(ref)}</b><small>${done?'ส่งงานสำเร็จ':'งานยกเลิก'}</small></div><div class="rider-job-price">${done?fee.toLocaleString('th-TH')+' บาท':'-'}</div></div><div class="rider-job-meta">📅 ${new Date(when).toLocaleString('th-TH')}${km?` · 📏 ${km.toFixed(1)} กม.`:''}</div><small class="main-rider-privacy-note">ข้อมูลติดต่อและที่อยู่ลูกค้าถูกซ่อนหลังจบงาน</small></article>`;
  }

  function armRiderAlertAudio(){
    if(riderAlertAudioArmed)return;
    riderAlertAudioArmed=true;
    try{
      const C=window.AudioContext||window.webkitAudioContext;
      if(!C)return;
      const c=window.__marketRiderAudioContext||new C();
      window.__marketRiderAudioContext=c;
      c.resume?.();
      const o=c.createOscillator(),g=c.createGain();
      g.gain.value=.0001;o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+.01);
    }catch(_e){}
  }

  function playRiderAlertSound(){
    if(!riderAlertAudioArmed)return;
    try{
      const C=window.AudioContext||window.webkitAudioContext;
      if(!C)return;
      const c=window.__marketRiderAudioContext||new C();
      window.__marketRiderAudioContext=c;c.resume?.();
      const now=c.currentTime;
      [880,1175,880,1175,988,1318].forEach((freq,i)=>{
        const d=i*.34,o=c.createOscillator(),g=c.createGain();
        o.type='square';o.frequency.value=freq;
        g.gain.setValueAtTime(.0001,now+d);
        g.gain.exponentialRampToValueAtTime(.34,now+d+.02);
        g.gain.setValueAtTime(.25,now+d+.18);
        g.gain.exponentialRampToValueAtTime(.0001,now+d+.30);
        o.connect(g);g.connect(c.destination);o.start(now+d);o.stop(now+d+.32);
      });
    }catch(_e){}
  }


  function riderJobInboxStatusLabel(status){
    const s=String(status||'');
    return ({creating:'รอ Rider รับงาน',waiting_rider:'รอ Rider รับงาน',created:'รอ Rider รับงาน',open:'รอ Rider รับงาน',
      accepted:'รับงานแล้ว',pickup_started:'กำลังไปรับสินค้า',picked_up:'รับสินค้าแล้ว',
      delivering:'กำลังจัดส่ง',completed:'ส่งสำเร็จ',cancelled:'ยกเลิก'})[s]||s||'-';
  }


  function stopRiderNewJobSound(){
    if(riderSoundRepeatTimer){clearTimeout(riderSoundRepeatTimer);riderSoundRepeatTimer=null;}
  }

  function playRiderNewJobSound(){
    stopRiderNewJobSound();
    playRiderAlertSound();
    // เตือนซ้ำอีก 2 รอบเพื่อให้ได้ยินง่ายขึ้น แต่ไม่วนไม่รู้จบ
    let n=0;
    const again=()=>{
      if(++n>2)return;
      riderSoundRepeatTimer=setTimeout(()=>{playRiderAlertSound();again();},2200);
    };
    again();
  }

  function syncRiderWaitingJobs(jobs,{notify=true}={}){
    const next=new Set(
      (Array.isArray(jobs)?jobs:[])
        .filter(j=>Boolean(j?.can_accept))
        .map(j=>String(j.batch_id||''))
        .filter(Boolean)
    );

    // Persist waiting IDs so a job that arrived while the rider screen was not open
    // is still recognized as NEW on the next foreground refresh instead of becoming
    // a silent "baseline" job.
    let previous=riderWaitingJobIds;
    if(!riderWaitingJobsBaseline){
      try{
        const saved=JSON.parse(localStorage.getItem(RIDER_WAITING_SEEN_KEY)||'[]');
        previous=new Set(Array.isArray(saved)?saved.map(String):[]);
      }catch(_e){previous=new Set();}
      riderWaitingJobsBaseline=true;
    }

    const added=[...next].filter(id=>!previous.has(id));
    riderWaitingJobIds=next;
    try{localStorage.setItem(RIDER_WAITING_SEEN_KEY,JSON.stringify([...next]));}catch(_e){}

    if(notify&&added.length){
      // In-page sound works after the rider has interacted with the PWA once.
      // Background/screen-off delivery is handled by Web Push + OS notification.
      playRiderNewJobSound();
      try{
        if('Notification' in window&&Notification.permission==='granted'){
          const addedJobs=(Array.isArray(jobs)?jobs:[]).filter(j=>added.includes(String(j?.batch_id||'')));
          const fares=addedJobs.map(j=>Number(j?.delivery_fee||0)).filter(n=>n>0);
          const fareText=fares.length===1?` · รายได้ ${fares[0].toLocaleString('th-TH')} บาท`:fares.length>1?` · รายได้รวม ${fares.reduce((s,n)=>s+n,0).toLocaleString('th-TH')} บาท`:'';
          new Notification('🛵 มีงาน Rider ใหม่',{
            body:`มีงานใหม่รอรับ ${added.length} งาน${fareText}`,
            tag:'market-rider-new-job',
            renotify:true,
            requireInteraction:true,
            silent:false
          });
        }
      }catch(_e){}
      const addedJobs=(Array.isArray(jobs)?jobs:[]).filter(j=>added.includes(String(j?.batch_id||'')));
      const totalFare=addedJobs.reduce((sum,j)=>sum+Number(j?.delivery_fee||0),0);
      showNotice(`🛵 มีงาน Rider ใหม่ ${added.length} งาน${totalFare>0?` · รายได้ ${totalFare.toLocaleString('th-TH')} บาท`:''}`);
    }
  }

  function riderMapLink(lat,lng,label='จุดหมาย'){
    const a=Number(lat),b=Number(lng);
    if(!Number.isFinite(a)||!Number.isFinite(b)||!a||!b)return '';
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${a},${b}`)}&travelmode=driving`;
  }

  function riderCoordinateText(lat,lng){
    const a=Number(lat),b=Number(lng);
    if(!Number.isFinite(a)||!Number.isFinite(b)||!a||!b)return 'ยังไม่มีพิกัด';
    return `${a.toFixed(6)}, ${b.toFixed(6)}`;
  }

  function riderProgressAction(job){
    if(!job?.is_mine)return '';
    const s=String(job.status||'');
    if(s==='accepted')return `<button type="button" class="primary rider-next-job" data-rider-advance-batch="${esc(job.batch_id)}" data-rider-next="pickup_started">🛵 เริ่มไปรับสินค้า</button>`;
    if(s==='pickup_started')return `<button type="button" class="primary rider-next-job" data-rider-advance-batch="${esc(job.batch_id)}" data-rider-next="picked_up">📦 รับสินค้าครบแล้ว</button>`;
    if(s==='picked_up')return `<button type="button" class="primary rider-next-job" data-rider-advance-batch="${esc(job.batch_id)}" data-rider-next="delivering">🏠 เริ่มนำส่งลูกค้า</button>`;
    if(s==='delivering'&&!job.delivery_arrived_at)return `<div class="rider-proof-action">
      <input class="rider-proof-input" type="file" accept="image/*" capture="environment" data-rider-proof-input="${esc(job.batch_id)}" hidden>
      <button type="button" class="primary rider-next-job" data-rider-proof-batch="${esc(job.batch_id)}">📷 ถ่ายภาพส่งมอบ / ถึงจุดส่ง</button>
      <small>ต้องแนบภาพส่งมอบก่อนจบขั้นตอนของ Rider</small>
    </div>`;
    if(s==='delivering'&&job.delivery_arrived_at)return `<div class="rider-job-owned">✅ ส่งหลักฐานแล้ว · ระบบจะปิดงานอัตโนมัติภายใน 1 ชั่วโมง</div>`;
    return `<div class="rider-job-owned">งานของคุณ · ${esc(riderJobInboxStatusLabel(job.status))}</div>`;
  }

  // KTB_MAIN_RIDER_ORDER_ITEMS_V1: Rider inside main marketplace app, not /rider/.
  // Read-only, optional UI; never changes acceptance, delivery status or push.
  let ktbMainRiderItemsRun=0;
  function ktbMainRiderItemsCss(){
    if(document.getElementById('ktb-main-rider-items-css'))return;
    const style=document.createElement('style');
    style.id='ktb-main-rider-items-css';
    style.textContent=`
      .ktb-main-rider-items{margin:10px 0;border:1px solid #dfe5ea;border-radius:12px;background:#f8fafc;overflow:hidden}
      .ktb-main-rider-items>summary{cursor:pointer;padding:11px 12px;font-size:14px;font-weight:700;list-style-position:inside}
      .ktb-main-rider-items>summary small{font-weight:400;color:#667085;margin-left:6px}
      .ktb-main-rider-items-body{padding:0 10px 10px;max-height:320px;overflow-y:auto}
      .ktb-main-rider-items-row{display:flex;align-items:center;gap:9px;padding:8px 0;border-top:1px solid #e5e9ed;font-size:13px}
      .ktb-main-rider-items-img,.ktb-main-rider-items-placeholder{width:40px;height:40px;border-radius:7px;flex:0 0 40px;object-fit:cover;background:#eef2f5}
      .ktb-main-rider-items-placeholder{display:grid;place-items:center}
      .ktb-main-rider-items-copy{min-width:0;flex:1;overflow-wrap:anywhere;line-height:1.4}
      .ktb-main-rider-items-copy small{display:block;color:#667085}
      .ktb-main-rider-items-qty{font-weight:800;flex:none}
      .ktb-main-rider-items-shop{font-size:12px;font-weight:800;color:#667085;padding:10px 0 5px}`;
    document.head.appendChild(style);
  }
  function ktbMainRiderSafeImage(value){
    if(!value)return '';
    try{const url=new URL(String(value),location.origin);return url.protocol==='https:'?url.href:''}catch(_e){return ''}
  }
  function ktbMainRiderOptionText(value){
    if(value==null||value==='')return '';
    let x=value;
    if(typeof x==='string'){try{x=JSON.parse(x)}catch(_e){return x.slice(0,220)}}
    if(Array.isArray(x))return x.map(v=>typeof v==='string'?v:(v&&typeof v==='object'?([v.group_name||v.group||v.label||'',v.name||v.value||v.option_name||''].filter(Boolean).join(': ')||JSON.stringify(v)):String(v))).join(', ').slice(0,220);
    if(x&&typeof x==='object')return Object.entries(x).map(([k,v])=>`${k}: ${typeof v==='object'?JSON.stringify(v):v}`).join(', ').slice(0,220);
    return String(x).slice(0,220);
  }
  function ktbMainRiderItemRowsHtml(items){
    const byShop=new Map();
    for(const item of items){
      const key=String(item.shop_id||item.shop_name||'');
      if(!byShop.has(key))byShop.set(key,{name:item.shop_name||'ร้านค้า',rows:[]});
      byShop.get(key).rows.push(item);
    }
    return [...byShop.values()].map(group=>`<div class="ktb-main-rider-items-shop">🏪 ${esc(group.name)}</div>${group.rows.map(item=>{
      const product=String(item.product_name||'สินค้า'),src=ktbMainRiderSafeImage(item.image_url);
      const picture=src?`<a href="${esc(src)}" target="_blank" rel="noopener noreferrer" title="ดูรูปสินค้า"><img class="ktb-main-rider-items-img" src="${esc(src)}" alt="${esc(product)}" loading="lazy"></a>`:'<span class="ktb-main-rider-items-placeholder">📦</span>';
      const opts=ktbMainRiderOptionText(item.options_json),note=String(item.note||'').slice(0,220);
      return `<div class="ktb-main-rider-items-row">${picture}<div class="ktb-main-rider-items-copy"><b>${esc(product)}</b>${opts?`<small>ตัวเลือก: ${esc(opts)}</small>`:''}${note?`<small>หมายเหตุ: ${esc(note)}</small>`:''}</div><span class="ktb-main-rider-items-qty">×${Math.max(0,Number(item.qty)||0)}</span></div>`;
    }).join('')}`).join('');
  }
  async function ktbMainRiderAttachItems(jobs){
    const run=++ktbMainRiderItemsRun;
    const mine=(Array.isArray(jobs)?jobs:[]).filter(j=>j?.is_mine&&j?.batch_id).slice(0,30);
    if(!mine.length)return;
    ktbMainRiderItemsCss();
    for(const job of mine){
      const card=document.querySelector(`[data-rider-job-batch="${CSS.escape(String(job.batch_id))}"]`);
      if(!card)continue;
      const details=document.createElement('details');
      details.className='ktb-main-rider-items';
      details.innerHTML='<summary>📦 รายการสินค้า <small>กำลังตรวจสอบ...</small></summary>';
      const pickup=card.querySelector('.rider-job-section');
      if(pickup)pickup.after(details);else card.appendChild(details);
    }
    const ids=[...new Set(mine.map(j=>String(j.batch_id)))];
    try{
      const {data,error}=await db.rpc('ktb_market_rider_batch_items',{p_batch_ids:ids});
      if(error)throw error;
      if(run!==ktbMainRiderItemsRun)return;
      const byBatch=new Map();
      for(const row of Array.isArray(data)?data:[]){
        const id=String(row.batch_id||'');
        if(!byBatch.has(id))byBatch.set(id,[]);
        byBatch.get(id).push(row);
      }
      for(const job of mine){
        const card=document.querySelector(`[data-rider-job-batch="${CSS.escape(String(job.batch_id))}"]`);
        const panel=card?.querySelector('.ktb-main-rider-items');
        if(!panel)continue;
        const list=byBatch.get(String(job.batch_id))||[];
        if(!list.length){
          panel.innerHTML='<summary>📦 รายการสินค้า <small>ไม่พบข้อมูลสินค้าเชื่อมกับงาน</small></summary>';
          continue;
        }
        const qty=list.reduce((n,row)=>n+Math.max(0,Number(row.qty)||0),0);
        panel.innerHTML=`<summary>📦 รายการสินค้า ${list.length} รายการ (${qty} ชิ้น) <small>แตะเพื่อตรวจสอบ</small></summary><div class="ktb-main-rider-items-body"></div>`;
        panel.addEventListener('toggle',()=>{
          if(!panel.open)return;
          const body=panel.querySelector('.ktb-main-rider-items-body');
          if(body&&!body.dataset.loaded){body.innerHTML=ktbMainRiderItemRowsHtml(list);body.dataset.loaded='1'}
        });
      }
    }catch(err){
      if(run!==ktbMainRiderItemsRun)return;
      console.warn('Main Rider: load linked market items failed',err?.message||err);
      for(const job of mine){
        const panel=document.querySelector(`[data-rider-job-batch="${CSS.escape(String(job.batch_id))}"] .ktb-main-rider-items`);
        if(panel)panel.innerHTML='<summary>📦 รายการสินค้า <small>โหลดไม่สำเร็จ กรุณาเปิดใหม่</small></summary>';
      }
    }
  }

  function riderJobCard(job){
    const waiting=Boolean(job?.can_accept);
    const mine=Boolean(job?.is_mine);
    const shops=Array.isArray(job?.shops)?job.shops:[];
    const shopHtml=shops.length?shops.map((s,i)=>{
      const map=riderMapLink(s.latitude,s.longitude,s.name);
      const coord=riderCoordinateText(s.latitude,s.longitude);
      const ready=String(s.order_status||'')==='ready';
      return `<div class="rider-stop ${ready?'rider-stop-ready':''}">
        <b>${i+1}. ${esc(s.name||'ร้านค้า')}</b>
        <div class="${ready?'rider-shop-ready':'rider-shop-preparing'}">${ready?'✅ สินค้าพร้อมให้เข้ารับ':'⏳ ร้านกำลังเตรียมสินค้า'}</div>
        ${s.address?`<small>${esc(s.address)}</small>`:''}
        <small>📌 พิกัด: ${esc(coord)}</small>
        <div class="rider-contact-actions">
          ${s.phone?`<a class="rider-mini-btn" href="tel:${esc(s.phone)}">☎ โทรร้าน</a>`:''}
          ${map?`<a class="rider-mini-btn map" href="${esc(map)}" target="_blank" rel="noopener">🧭 นำทางไปจุดรับ</a>`:''}
        </div>
      </div>`;
    }).join(''):'<div class="muted">ไม่พบรายละเอียดร้าน</div>';

    const customer=mine?(job?.customer_name||'-'):(job?.customer_name_preview||'-'),phone=mine?(job?.customer_phone||''):'',address=mine?(job?.delivery_address||'-'):(job?.delivery_area||'ไม่ระบุพื้นที่');
    const deliveryMap=mine?riderMapLink(job?.delivery_lat,job?.delivery_lng,'จุดส่งลูกค้า'):'';
    const deliveryCoord=mine?riderCoordinateText(job?.delivery_lat,job?.delivery_lng):'แสดงหลังรับงาน';
    const fee=Number(job?.delivery_fee||0),km=Number(job?.distance_km||0);
    // Show the same group reference as the shop; never present a batch ID as an order ID.
    // The internal batch_id is intentionally unchanged for all Rider actions.
    const orderRef=String(job?.group_id||'').replace(/-/g,'').slice(0,8).toUpperCase();
    const batchRef=String(job?.batch_id||'').replace(/-/g,'').slice(0,8).toUpperCase();
    const displayRef=orderRef?`เลขอ้างอิง #${orderRef}`:`รหัสงาน Rider #${batchRef}`;

    return `<article class="rider-job-card ${waiting?'waiting':mine?'mine':''}" data-rider-job-batch="${esc(job.batch_id)}">
      <div class="rider-job-card-head">
        <div><b>${esc(displayRef)}</b><small>${esc(riderJobInboxStatusLabel(job?.status))}</small></div>
        <div class="rider-job-price">${fee?'รายได้ '+fee.toLocaleString('th-TH')+' บาท':'รอข้อมูลค่าจัดส่ง'}</div>
      </div>
      <div class="rider-job-meta">${km?`📏 ระยะทางที่ระบบบันทึก ${km.toFixed(1)} กม.`:'📏 ระยะทาง: ยังไม่มีข้อมูล'}${shops.length?` · 🏪 ${shops.length} จุดรับ`:''}</div>

      <div class="rider-job-section"><strong>จุดรับสินค้า</strong>${shopHtml}</div>

      <div class="rider-job-section">
        <strong>จุดส่งลูกค้า</strong>
        <div>👤 ${esc(customer)}</div>
        ${phone?`<a href="tel:${esc(phone)}">☎ ${esc(phone)}</a>`:''}
        <div>📍 ${esc(address)}</div>
        ${mine?`<small>📌 พิกัด: ${esc(deliveryCoord)}</small>`:''}
        <div class="rider-contact-actions">
          ${phone?`<a class="rider-mini-btn" href="tel:${esc(phone)}">☎ โทรลูกค้า</a>`:''}
          ${deliveryMap?`<a class="rider-mini-btn map" href="${esc(deliveryMap)}" target="_blank" rel="noopener">🧭 นำทางไปจุดส่ง</a>`:''}
        </div>
      </div>

      ${waiting?`<button type="button" class="primary rider-accept-job" data-rider-accept-batch="${esc(job.batch_id)}">✅ รับงานนี้</button>`:riderProgressAction(job)}
    </article>`;
  }

  async function fillRiderInboxFareFallback(jobs){
    const rows=Array.isArray(jobs)?jobs:[];
    const ids=[...new Set(rows.map(j=>j?.batch_id).filter(Boolean).map(String))];
    if(!ids.length)return rows;
    try{
      const {data,error}=await db.rpc('market_my_rider_job_fares',{p_batch_ids:ids});
      if(error)throw error;
      const fareRows=Array.isArray(data)?data:(data?.jobs||[]);
      const fares=new Map(fareRows.map(j=>[String(j.batch_id),j]));
      return rows.map(job=>{
        const fallback=fares.get(String(job.batch_id||''));
        if(!fallback)return job;
        return {...job,
          delivery_fee:Number(job.delivery_fee||0)>0?job.delivery_fee:fallback.delivery_fee,
          distance_km:Number(job.distance_km||0)>0?job.distance_km:fallback.distance_km
        };
      });
    }catch(err){
      console.warn('โหลดค่าจัดส่งสำรองไม่สำเร็จ',err?.message||err);
      return rows;
    }
  }

  async function loadRiderJobInbox({quiet=false}={}){
    const box=$('riderJobInbox');
    if(!db||!session||myRiderApplication?.status!=='approved'){
      if(box)box.innerHTML='<p class="muted">บัญชีนี้ยังไม่ได้รับสิทธิ์เป็น Rider</p>';
      return [];
    }
    if(box&&!quiet)box.innerHTML='<p class="muted">กำลังโหลดงาน Rider...</p>';
    try{
      // SECURITY: Always use Phase 2 privacy-filtered RPC. Never fall back to a legacy RPC
      // that may return full customer contact details before the rider accepts a job.
      let {data,error}=await db.rpc('market_my_rider_job_inbox');
      if(error)throw error;
      const hydrated=await fillRiderInboxFareFallback(Array.isArray(data)?data:(data?.jobs||[]));
      const seenBatchIds=new Set();
      const jobs=hydrated.filter(job=>{
        const batchId=String(job?.batch_id||'');
        if(!batchId||seenBatchIds.has(batchId))return false;
        seenBatchIds.add(batchId);
        const shops=Array.isArray(job?.shops)?job.shops:[];
        // An open job without a pickup is an incomplete/orphan batch and must
        // never be offered to a Rider. After proof submission there is no more
        // Rider action, so move it out of the current-work screen immediately.
        if(job?.can_accept&&shops.length===0)return false;
        if(job?.is_mine&&job?.delivery_arrived_at)return false;
        return true;
      });
      syncRiderWaitingJobs(jobs,{notify:true});
      if(box)box.innerHTML=jobs.length?jobs.map(riderJobCard).join(''):'<div class="rider-job-empty">✅ ตอนนี้ยังไม่มีงานใหม่หรืองานที่ต้องดำเนินการ</div>';
      void ktbMainRiderAttachItems(jobs);
      return jobs;
    }catch(err){
      if(box)box.innerHTML=`<p class="muted">โหลดงาน Rider ไม่สำเร็จ: ${esc(err?.message||err)}</p>`;
      return [];
    }
  }

  async function acceptRiderJob(batchId){
    if(!db||!session||myRiderApplication?.status!=='approved')return alert('บัญชีนี้ยังไม่ได้รับสิทธิ์เป็น Rider');
    // V0.5.22.96: do not reject from a client-side preflight.
    // The inbox RPC already filters pickup/cancelled jobs, and the atomic
    // market_rider_accept_delivery_batch RPC remains the server-side authority.
    if(!confirm('ยืนยันรับงานนี้? เมื่อรับแล้วงานจะถูกล็อกให้คุณทันที'))return;
    const btn=document.querySelector(`[data-rider-accept-batch="${CSS.escape(String(batchId))}"]`);
    if(btn){btn.disabled=true;btn.textContent='กำลังรับงาน...';}
    try{
      const {data,error}=await db.rpc('market_rider_accept_delivery_batch',{p_batch_id:batchId});
      if(error)throw error;
      alert('✅ รับงานเรียบร้อยแล้ว');
      await loadRiderJobInbox();
    }catch(err){
      alert('รับงานไม่สำเร็จ: '+(err?.message||err));
      await loadRiderJobInbox({quiet:true});
    }
  }


  async function advanceRiderJob(batchId,nextStatus){
    if(!db||!session||myRiderApplication?.status!=='approved')return alert('บัญชีนี้ยังไม่ได้รับสิทธิ์เป็น Rider');
    const labels={
      pickup_started:'เริ่มไปรับสินค้า',
      picked_up:'ยืนยันว่ารับสินค้าครบแล้ว',
      delivering:'เริ่มนำส่งลูกค้า',
      arrived:'ยืนยันว่าถึงจุดส่งแล้ว'
    };
    if(!confirm(`${labels[nextStatus]||'ดำเนินการขั้นถัดไป'} ใช่หรือไม่?`))return;
    const btn=document.querySelector(`[data-rider-advance-batch="${CSS.escape(String(batchId))}"]`);
    if(btn){btn.disabled=true;btn.textContent='กำลังอัปเดต...';}
    try{
      const {error}=await db.rpc('market_rider_advance_delivery_batch',{p_batch_id:batchId,p_action:nextStatus});
      if(error)throw error;
      await loadRiderJobInbox();
      showNotice('อัปเดตสถานะงาน Rider แล้ว');
    }catch(err){
      alert('อัปเดตงานไม่สำเร็จ: '+(err?.message||err));
      await loadRiderJobInbox({quiet:true});
    }
  }


  async function submitRiderDeliveryProof(batchId,file){
    if(!db||!session||myRiderApplication?.status!=='approved')return alert('บัญชีนี้ยังไม่ได้รับสิทธิ์เป็น Rider');
    if(!file)return;
    let path='';
    const btn=document.querySelector(`[data-rider-proof-batch="${CSS.escape(String(batchId))}"]`);
    if(btn){btn.disabled=true;btn.textContent='กำลังอัปโหลดภาพ...';}
    try{
      const packed=await compressImage(file,{maxWidth:1600,maxHeight:1600,maxBytes:650*1024});
      path=`${batchId}/${session.user.id}/delivery-${Date.now()}.webp`;
      const {error:up}=await db.storage.from('rider-delivery-proof').upload(path,packed,{
        contentType:'image/webp',upsert:false,cacheControl:'604800'
      });
      if(up)throw up;

      const {error}=await db.rpc('market_rider_submit_delivery_proof',{
        p_batch_id:batchId,p_proof_path:path
      });
      if(error)throw error;

      showNotice('📷 บันทึกภาพส่งมอบแล้ว · ระบบจะปิดงานอัตโนมัติภายใน 1 ชั่วโมง');
      playRiderAlertSound();
      await loadRiderJobInbox();
    }catch(err){
      if(path){
        try{await db.storage.from('rider-delivery-proof').remove([path])}catch(_e){}
      }
      alert('บันทึกภาพส่งมอบไม่สำเร็จ: '+(err?.message||err));
      if(btn){btn.disabled=false;btn.textContent='📷 ถ่ายภาพส่งมอบ / ถึงจุดส่ง';}
    }
  }

  function notifyRiderNewJob(){
    playRiderAlertSound();
    try{
      if('Notification' in window && Notification.permission==='granted'){
        new Notification('🛵 มีงาน Rider ใหม่',{body:'มีงาน Delivery ใหม่รอรับ กด “งาน Rider” เพื่อดูรายละเอียด',tag:'market-rider-new-job'});
      }
    }catch(_e){}
    if(document.visibilityState==='visible')showNotice('🛵 มีงาน Rider ใหม่รอรับ');
  }

  function stopRiderJobRealtime(){
    if(riderJobsRealtimeChannel&&db){
      try{db.removeChannel(riderJobsRealtimeChannel)}catch(_e){}
    }
    riderJobsRealtimeChannel=null;
    if(riderWaitingJobPollTimer){clearInterval(riderWaitingJobPollTimer);riderWaitingJobPollTimer=null;}
    stopRiderNewJobSound();
    riderWaitingJobIds=new Set();
    riderWaitingJobsBaseline=false;
  }

  function startRiderJobRealtime(){
    stopRiderJobRealtime();
    if(!db||!session||myRiderApplication?.status!=='approved'||!myRiderOnline||!db.channel)return;
    try{
      riderJobsRealtimeChannel=db.channel('market-rider-jobs-'+session.user.id)
        .on('postgres_changes',{event:'INSERT',schema:'public',table:'market_delivery_batches'},async()=>{
          await loadRiderJobInbox({quiet:true});
        })
        .on('postgres_changes',{event:'UPDATE',schema:'public',table:'market_delivery_batches'},async(payload)=>{
          const changed=payload?.new||{};
          const mine=changed.rider_phone&&myRiderApplication?.phone&&String(changed.rider_phone)===String(myRiderApplication.phone);
          if(mine)playRiderAlertSound();
          // Remove stale waiting card immediately when customer cancels rider dispatch / switches to pickup.
          if(changed.id&&(changed.status==='cancelled'||changed.accepted_at)){
            document.querySelector(`[data-rider-job-batch="${CSS.escape(String(changed.id))}"]`)?.remove();
          }
          await loadRiderJobInbox({quiet:true});
        })
        .subscribe();
      if(!riderWaitingJobPollTimer){
        riderWaitingJobPollTimer=setInterval(()=>{
          if(document.visibilityState==='visible'&&myRiderApplication?.status==='approved'&&myRiderOnline)loadRiderJobInbox({quiet:true});
        },180000);
      }
    }catch(err){console.warn('rider realtime skipped',err);}
  }

  function editApprovedRiderProfile(){
    const a=myRiderApplication;
    const form=$('riderApplyForm'),approved=$('riderApprovedBox'),title=$('riderApplyTitle'),status=$('riderApplyStatusBox');
    if(!a||a.status!=='approved'||!form)return;
    approved?.classList.add('hidden');
    $('riderPreApplyInfo')?.classList.add('hidden');
    form.classList.remove('hidden');
    form.dataset.mode='edit';
    [...form.elements].forEach(el=>el.disabled=false);
    form.elements.rider_name.value=a.display_name||currentDisplayName()||'';
    form.elements.rider_phone.value=a.phone||'';
    form.elements.vehicle_plate.value=a.vehicle_plate||'';
    if(form.elements.service_area_consent)form.elements.service_area_consent.checked=true;
    if(form.elements.rider_terms_consent)form.elements.rider_terms_consent.checked=true;
    if(form.elements.rider_line_ack)form.elements.rider_line_ack.checked=true;
    if(title)title.textContent='✏️ แก้ไขข้อมูล Rider';
    if(status)status.innerHTML='สถานะ: <b>✅ อนุมัติแล้ว</b><br><small>การแก้ข้อมูลไม่ทำให้สิทธิ์การเป็น Rider หาย และไม่ต้องสมัครใหม่</small>';
    form.querySelector('button[type=submit]').textContent='💾 บันทึกข้อมูล Rider';
  }

  function acknowledgeRiderDetails(){
    const info=$('riderPreApplyInfo'),form=$('riderApplyForm');
    if(!form)return;
    if(!session){
      closeModal('riderApplyModal');
      openModal('authModal');
      return alert('รับทราบรายละเอียดแล้ว กรุณาเข้าสู่ระบบหรือสมัครสมาชิกก่อนส่งใบสมัครเป็น Rider');
    }
    info?.classList.add('hidden');
    form.classList.remove('hidden');
    form.scrollIntoView({behavior:'smooth',block:'start'});
  }

  async function openRiderApplication(){
    if(!session){
      myRiderApplication=null;
      fillRiderApplicationModal();
      openModal('riderApplyModal');
      return;
    }
    await loadMyRiderApplication();
    fillRiderApplicationModal();
    openModal('riderApplyModal');
  }

  async function submitRiderApplication(ev){
    ev.preventDefault();
    if(!db||!session)return openModal('authModal');
    const f=ev.currentTarget;
    const name=normalizeRiderFullName(f.elements.rider_name.value);
    if(!name)return alert('กรุณากรอกชื่อ–นามสกุลจริงตามเอกสาร เช่น สมชาย ใจดี (ไม่ใช้ชื่อเล่น ชื่อร้าน หรือตัวเลข)');
    const phone=String(f.elements.rider_phone.value||'').trim();
    const areaConsent=Boolean(f.elements.service_area_consent?.checked);
    const termsConsent=Boolean(f.elements.rider_terms_consent?.checked);
    const lineAck=Boolean(f.elements.rider_line_ack?.checked);
    const area='อำเภอกระทุ่มแบนและพื้นที่ใกล้เคียงตามที่ระบบกำหนด';
    const plate=String(f.elements.vehicle_plate.value||'').trim();
    if(!phone||!plate||!areaConsent||!termsConsent||!lineAck)return alert('กรุณากรอกข้อมูลให้ครบ และรับทราบพื้นที่ให้บริการ เงื่อนไข Rider และขั้นตอนเข้ากลุ่ม LINE');
    const btn=f.querySelector('button[type=submit]');
    btn.disabled=true;btn.textContent='กำลังส่งใบสมัคร...';
    try{
      const editing=f.dataset.mode==='edit' && myRiderApplication?.status==='approved';
      const rpcName=editing?'market_update_my_rider_profile':'market_apply_as_rider';
      const {error}=await db.rpc(rpcName,{
        p_display_name:name,p_phone:phone,p_service_area:area,p_vehicle_plate:plate
      });
      if(error)throw error;
      await loadMyRiderApplication();
      fillRiderApplicationModal();
      alert(editing?'บันทึกชื่อ–นามสกุลจริงและข้อมูล Rider เรียบร้อยแล้ว':'ส่งใบสมัครเป็น Rider แล้ว\n\nขั้นตอนต่อไป: กดปุ่มเข้าร่วมกลุ่ม LINE Rider ในหน้านี้ แล้วแจ้งชื่อ–นามสกุลจริงที่สมัคร\nรอ Admin ตรวจสอบ อนุมัติ และแจ้งนัดหมายส่งเอกสาร 2 รายการ');
    }catch(err){
      alert('ส่งใบสมัครไม่สำเร็จ: '+(err?.message||err));
    }finally{
      btn.disabled=false;
      if(f.dataset.mode==='edit')btn.textContent='💾 บันทึกข้อมูล Rider';
      else if(myRiderApplication?.status!=='pending')btn.textContent='ส่งใบสมัครเป็น Rider';
    }
  }

  async function loadAdminRiderApplicants(){
    const box=$('adminRiderApplicantList');
    if(!box||!db||profile?.role!=='admin')return;
    box.innerHTML='<p class="muted">กำลังโหลดคำขอสมัครเป็น Rider...</p>';
    try{
      const {data,error}=await db.rpc('market_admin_rider_applications');
      if(error)throw error;
      const rows=data||[];
      const ktbAdminCodes=await ktbLoadAdminCodes();
      const pending=rows.filter(x=>x.status==='pending');
      box.innerHTML=rows.length?rows.map(a=>`<div style="padding:12px 0;border-bottom:1px solid #eee">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <div><b>${esc(a.display_name||'-')}</b>${a.status==='approved'&&ktbAdminCodes.get(String(a.user_id))?`<small class="muted" style="display:block">รหัส Rider: ${esc(ktbAdminCodes.get(String(a.user_id)))}</small>`:''} · <a href="tel:${esc(a.phone||'')}">${esc(a.phone||'-')}</a>
          <small class="muted" style="display:block">พื้นที่: ${esc(a.service_area||'-')} · ทะเบียน: ${esc(a.vehicle_plate||'-')}</small>
          <small class="muted" style="display:block">${riderApplicationStatusText(a.status)} · สมัคร ${a.created_at?new Date(a.created_at).toLocaleString('th-TH'):'-'}</small></div>
          <div>${a.status==='pending'?`<button type="button" class="primary" data-rider-approve="${a.user_id}">✅ อนุมัติ</button> <button type="button" class="danger" data-rider-reject="${a.user_id}">ไม่อนุมัติ</button>`:a.status==='approved'?`<span class="muted">${riderApplicationStatusText(a.status)}</span> <button type="button" class="danger" data-rider-revoke="${a.user_id}">🚫 ยกเลิกการอนุมัติ</button>`:`<span class="muted">${riderApplicationStatusText(a.status)}</span>`}</div>
        </div>
      </div>`).join(''):'<p class="muted">ยังไม่มีคำขอสมัครเป็น Rider</p>';
      const status=$('riderRegistryStatus');
      if(status&&pending.length)status.textContent=`มีคำขอรอตรวจสอบ ${pending.length} คน`;
    }catch(err){
      box.innerHTML=`<p class="muted">โหลดคำขอสมัครเป็น Rider ไม่ได้: ${esc(err?.message||err)}</p>`;
    }
  }

  async function decideRiderApplication(userId,approve){
    if(!db||profile?.role!=='admin')return;
    let note='';
    if(!approve){
      note=prompt('เหตุผลที่ยังไม่อนุมัติ (ผู้สมัครจะเห็นข้อความนี้)')||'';
      if(note===null)return;
    }
    if(!confirm(approve?'ยืนยันตรวจสอบชื่อ–นามสกุลจริงและการแจ้งสมัครในกลุ่ม LINE แล้ว และจะประสานนัดหมายส่งสำเนาบัตรประชาชนกับสำเนาใบอนุญาตขับขี่\n\nอนุมัติ Rider คนนี้?':'ยืนยันไม่อนุมัติคำขอนี้?'))return;
    try{
      const {error}=await db.rpc('market_admin_decide_rider_application',{
        p_user_id:userId,p_approve:approve,p_admin_note:note
      });
      if(error)throw error;
      await loadAdminRiderApplicants();
      await loadRiderAdminPanel();
      showNotice(approve?'อนุมัติ Rider เรียบร้อยแล้ว และเพิ่มเข้ารายชื่อ Rider ในระบบแล้ว':'อัปเดตคำขอสมัครเป็น Rider แล้ว');
    }catch(err){
      alert('อัปเดตคำขอไม่สำเร็จ: '+(err?.message||err));
    }
  }

  async function revokeRiderApproval(userId){
    if(!db||profile?.role!=='admin')return;
    const note=prompt('เหตุผลที่ยกเลิกการอนุมัติ Rider (Rider จะเห็นข้อความนี้)')||'';
    if(!confirm('ยืนยันยกเลิกการอนุมัติ Rider คนนี้?\n\nหลังยกเลิก Rider จะไม่สามารถรับงานใหม่หรือเปิดสถานะพร้อมรับงานได้ และประวัติงานเดิมจะไม่ถูกลบ'))return;
    try{
      const {error}=await db.rpc('market_admin_revoke_rider_approval',{
        p_user_id:userId,p_admin_note:note
      });
      if(error)throw error;
      await loadAdminRiderApplicants();
      await loadRiderAdminPanel();
      showNotice('ยกเลิกการอนุมัติ Rider เรียบร้อยแล้ว');
    }catch(err){
      alert('ยกเลิกการอนุมัติไม่สำเร็จ: '+(err?.message||err));
    }
  }

  function riderJobStatusLabel(status){
    return ({created:'รอ Rider รับงาน',accepted:'Rider รับงานแล้ว',pickup_started:'กำลังไปรับสินค้า',picked_up:'รับสินค้าแล้ว',delivering:'กำลังจัดส่ง',completed:'ส่งสำเร็จ',cancelled:'ยกเลิก'})[status]||status||'-';
  }
  async function loadRiderAdminPanel(){
    if(!db||profile?.role!=='admin')return;
    loadAdminRiderApplicants();
    const list=$('adminRiderList'),jobs=$('adminRiderJobs'),status=$('riderRegistryStatus');
    if(list)list.innerHTML='<p class="muted">กำลังโหลดรายชื่อ Rider...</p>';
    if(jobs)jobs.innerHTML='<p class="muted">กำลังโหลดงาน Delivery...</p>';
    try{
      const [{data:riders,error:e1},{data:recent,error:e2}]=await Promise.all([
        db.rpc('market_admin_rider_directory'),
        db.rpc('market_admin_recent_rider_jobs',{p_limit:50})
      ]);
      if(e1)throw e1;if(e2)throw e2;
      const rows=riders||[];
      const ktbAdminDirectoryCodes=await ktbLoadAdminCodes();
      if(status)status.textContent=`${rows.length.toLocaleString('th-TH')} คนในทะเบียน`;
      if(list)list.innerHTML=rows.length?rows.map(r=>{const systemRider=r.source==='rider_profiles';const sourceLabel=systemRider?' · บัญชี Rider ในระบบ':r.source==='admin'?' · Admin เพิ่ม':' · พบจากงาน Delivery';const action=systemRider?`<div style="display:flex;flex-direction:column;gap:5px;align-items:flex-start"><button type="button" class="secondary" data-rider-native-test="${esc(r.id)}" ${r.enabled?'':'disabled'}>🔔 ทดสอบ Native</button><small class="muted" data-rider-native-test-result="${esc(r.id)}">${r.enabled?'ทดสอบ Android App เฉพาะคนนี้':'บัญชี Rider ยังไม่เปิดใช้งาน'}</small></div>`:`<button type="button" class="${r.enabled?'danger':'secondary'}" data-rider-toggle="${r.id}" data-rider-enabled="${r.enabled?'true':'false'}">${r.enabled?'ปิดใช้งาน':'เปิดใช้งาน'}</button>`;return `<div style="display:grid;grid-template-columns:minmax(150px,1.5fr) minmax(125px,1fr) minmax(90px,.7fr) minmax(110px,.8fr) minmax(150px,1.15fr);gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid #eee"><div><b>${esc(r.display_name||'ไม่ระบุชื่อ')}</b>${ktbAdminDirectoryCodes.get(String(r.id||r.user_id||''))?`<small class="muted" style="display:block">รหัส Rider: ${esc(ktbAdminDirectoryCodes.get(String(r.id||r.user_id||'')))}</small>`:''}<small class="muted" style="display:block">${r.enabled?'🟢 เปิดใช้งาน':'⚫ ปิดใช้งาน'}${sourceLabel}</small></div><div><a href="tel:${esc(r.phone||'')}">${esc(r.phone||'-')}</a></div><div><b>${Number(r.active_jobs||0)}</b><small class="muted" style="display:block">งานกำลังทำ</small></div><div><b>${Number(r.completed_jobs||0)}</b><small class="muted" style="display:block">ส่งสำเร็จ</small></div>${action}</div>`}).join(''):'<p class="muted">ยังไม่มี Rider ในระบบ</p>';
      const jr=recent||[];
      // Read-only Admin lookup: display the shop's group_id; keep batch_id unchanged
      // for all Rider operations. Failure here must not block the existing Admin page.
      const adminOrderRefs=new Map();
      if(jr.length){
        try{
          const {data:refs,error:refsError}=await db.rpc('market_admin_rider_order_refs_v1',{p_limit:50});
          if(refsError)throw refsError;
          (refs||[]).forEach(r=>{
            if(r.batch_id&&r.group_id)adminOrderRefs.set(String(r.batch_id).toLowerCase(),String(r.group_id));
          });
        }catch(err){
          console.warn('Admin order number lookup unavailable:',err?.message||err);
        }
      }
      if(jobs)jobs.innerHTML=jr.length?jr.map(j=>{const shopGroupId=adminOrderRefs.get(String(j.batch_id||'').toLowerCase())||'';const shopOrderNo=shopGroupId.replace(/-/g,'').slice(0,8).toUpperCase();const riderBatchNo=String(j.batch_id||'').replace(/-/g,'').slice(0,8).toUpperCase();const genuinelyWaiting=['creating','waiting_rider','created','open'].includes(String(j.status||''));const hasRider=!!(j.rider_name||j.rider_phone);const riderTitle=hasRider?(j.rider_name||'ไม่ระบุชื่อ Rider'):(genuinelyWaiting?'รอ Rider รับงาน':'ไม่พบข้อมูล Rider (งานเก่า)');const riderSub=j.rider_phone?`<a href="tel:${esc(j.rider_phone)}">${esc(j.rider_phone)}</a>`:(genuinelyWaiting?'ยังไม่มีเบอร์':'ไม่มีข้อมูลผู้รับงานที่บันทึกไว้');return `<div style="display:grid;grid-template-columns:minmax(130px,1fr) minmax(170px,1.5fr) minmax(120px,1fr) minmax(120px,1fr);gap:10px;padding:9px 0;border-bottom:1px solid #eee"><div><b>${shopOrderNo?`เลขออเดอร์ #${esc(shopOrderNo)}`:'เลขออเดอร์ -'}</b><small class="muted" style="display:block">รหัสงาน Rider #${esc(riderBatchNo||'-')}${j.rider_job_id?` · Job ${esc(String(j.rider_job_id).slice(0,10))}`:''}</small></div><div><b>${hasRider?'🛵 ':genuinelyWaiting?'⏳ ':'⚠️ '}${esc(riderTitle)}</b><small style="display:block">${riderSub}</small></div><div><b>${esc(riderJobStatusLabel(j.status))}</b><small class="muted" style="display:block">${j.accepted_at?new Date(j.accepted_at).toLocaleString('th-TH'):'-'}</small></div><div><b>${j.delivery_fee?Number(j.delivery_fee).toLocaleString('th-TH')+' บาท':'-'}</b><small class="muted" style="display:block">${j.distance_km?Number(j.distance_km).toFixed(1)+' กม.':''}</small></div></div>`}).join(''):'<p class="muted">ยังไม่มีงาน Delivery</p>';
    }catch(err){
      const msg='ยังโหลดทะเบียน Rider ไม่ได้: '+(err?.message||'กรุณารัน SQL V0.5.22.15');
      if(list)list.innerHTML=`<p class="muted">${esc(msg)}</p>`;
      if(jobs)jobs.innerHTML='';
    }
  }
  async function saveAdminRider(ev){
    ev.preventDefault();
    if(!db||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    const f=ev.currentTarget,name=f.elements.rider_name.value.trim(),phone=f.elements.rider_phone.value.trim();
    if(!normalizeRiderFullName(name))return alert('กรุณากรอกชื่อ–นามสกุลจริงของ Rider เช่น สมชาย ใจดี');
    if(!phone)return alert('กรอกเบอร์โทร Rider ให้ครบ');
    try{
      const {error}=await db.rpc('market_admin_upsert_rider',{p_name:name,p_phone:phone});
      if(error)throw error;
      f.reset();await loadRiderAdminPanel();showNotice('บันทึก Rider ในทะเบียนแล้ว');
    }catch(err){alert('เพิ่ม Rider ไม่สำเร็จ: '+(err?.message||err));}
  }
  async function toggleAdminRider(id,enabled){
    if(!db||profile?.role!=='admin')return;
    try{
      const {error}=await db.rpc('market_admin_set_rider_enabled',{p_rider_id:id,p_enabled:!enabled});
      if(error)throw error;await loadRiderAdminPanel();
    }catch(err){alert('เปลี่ยนสถานะ Rider ไม่สำเร็จ: '+(err?.message||err));}
  }


  async function testAdminRiderNativePush(userId,btn){
    if(!db||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    userId=String(userId||'').trim();
    if(!userId)return;
    if(!confirm('ส่ง Native Push ทดสอบไปยัง Rider คนนี้ตอนนี้?\n\nระบบจะส่งเสียง/แจ้งเตือนแบบเดียวกับงาน Rider จริง แต่จะไม่สร้าง Order, Delivery หรืองาน Rider ใหม่'))return;
    const old=btn?.textContent||'🔔 ทดสอบ Native';
    const result=document.querySelector(`[data-rider-native-test-result="${CSS.escape(userId)}"]`);
    if(btn){btn.disabled=true;btn.textContent='⏳ กำลังทดสอบ...';}
    if(result)result.textContent='กำลังส่งไปยัง FCM...';
    try{
      const {data,error}=await db.functions.invoke('admin-test-rider-push',{body:{user_id:userId}});
      if(error)throw error;
      const riderName=String(data?.rider_name||'Rider คนนี้');
      const tokens=Number(data?.tokens||0);
      const sent=Number(data?.sent||0);
      const failed=Number(data?.failed||0);
      const removed=Number(data?.removed||0);
      const time=new Date().toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'});
      if(data?.reason==='no_native_token'||tokens===0){
        if(result)result.textContent=`⚠️ ไม่พบ Native token · ${time}`;
        alert(`⚠️ ${riderName} ยังไม่มี Android Native FCM token ที่ Active\n\nถ้าใช้งานผ่าน Android App ให้เปิดแอปและเข้าสู่ระบบอีกครั้ง แล้วค่อยทดสอบใหม่`);
        return;
      }
      if(sent>0&&failed===0){
        if(result)result.textContent=`✅ FCM accepted ${sent}/${tokens} · ${time}`;
        alert(`✅ ส่ง Native Push ทดสอบให้ ${riderName} แล้ว\nFCM accepted ${sent}/${tokens} เครื่อง${removed?` · ปิด token เก่า ${removed}`:''}\n\nหมายเหตุ: accepted หมายถึง Firebase รับข้อความแล้ว ให้ตรวจที่เครื่อง Rider ว่าการแจ้งเตือนขึ้นทันทีหรือไม่`);
        return;
      }
      if(result)result.textContent=`⚠️ FCM ${sent}/${tokens} · fail ${failed} · ${time}`;
      alert(`⚠️ ทดสอบ Native Push ของ ${riderName}\nสำเร็จ ${sent}/${tokens} เครื่อง · ไม่สำเร็จ ${failed}${removed?` · ปิด token เก่า ${removed}`:''}\n\nดู Edge Function Logs ของ admin-test-rider-push เพื่อดูรายละเอียด`);
    }catch(err){
      if(result)result.textContent='❌ ทดสอบไม่สำเร็จ';
      alert('ทดสอบ Native Push ไม่สำเร็จ: '+(err?.message||err));
    }finally{
      if(btn){btn.disabled=false;btn.textContent=old;}
    }
  }

  // Admin-only Sales Report. Separate from legacy visitor analytics.
  let adminSalesPeriod='7d';
  let adminSalesLoading=false;
  function ensureAdminSalesReportUI(){
    if(profile?.role!=='admin'||$('adminSalesReport'))return;
    const host=document.querySelector('#adminPanel .analytics-panel');
    if(!host)return;
    const section=document.createElement('section');
    section.id='adminSalesReport';
    section.className='ktb-sales-section';
    section.innerHTML=`<div class="ktb-sales-head"><div><h3>🧾 ยอดขายและออเดอร์รวมทุกร้าน</h3><p class="muted">ข้อมูลคำสั่งซื้อผ่านโครงการโดยตรง • ไม่รวมยอดขายหน้าร้านหรือแพลตฟอร์มอื่น • ยอดขายไม่รวมค่าจัดส่ง</p></div><button type="button" class="secondary" id="adminSalesRefresh">↻ อัปเดตยอด</button></div>
      <div class="ktb-sales-filters" aria-label="ช่วงเวลารายงานยอดขาย">
        <button type="button" data-sales-period="today">วันนี้</button><button type="button" data-sales-period="7d" class="active">7 วัน</button><button type="button" data-sales-period="30d">30 วัน</button><button type="button" data-sales-period="all">ทั้งหมด</button>
      </div>
      <p class="muted ktb-sales-note">นับตามวันที่สร้างออเดอร์ (เวลาไทย) • หนึ่งร้านเท่ากับหนึ่งออเดอร์ • ออเดอร์สำเร็จไม่นับรายการคืนเงินสำเร็จ</p>
      <div id="adminSalesStatus" class="muted" role="status" aria-live="polite">เลือกช่วงเวลาเพื่อโหลดรายงาน</div>
      <div id="adminSalesMetrics" class="ktb-sales-metrics"></div>
      <div class="ktb-sales-table-head"><h4>ยอดขายแยกตามร้านค้า</h4><small class="muted">เรียงยอดขายมากไปน้อย</small></div>
      <div class="ktb-sales-table-wrap"><table class="ktb-sales-table"><thead><tr><th scope="col">ร้านค้า</th><th scope="col">ออเดอร์ทั้งหมด</th><th scope="col">สำเร็จ</th><th scope="col">ยกเลิก</th><th scope="col">กำลังดำเนินการ</th><th scope="col">ยอดขายสำเร็จ</th></tr></thead><tbody id="adminSalesShopRows"><tr><td colspan="6">รอโหลดข้อมูล</td></tr></tbody></table></div>`;
    host.appendChild(section);
    if(!$('ktbSalesStyle')){
      const style=document.createElement('style');style.id='ktbSalesStyle';
      style.textContent=`#adminPanel .ktb-sales-section{margin-top:26px;border:1px solid #dbe3ed;border-radius:17px;padding:18px;background:#fff;box-shadow:0 4px 15px rgba(15,23,42,.04)}#adminPanel .ktb-sales-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}#adminPanel .ktb-sales-head h3{margin:0 0 6px}#adminPanel .ktb-sales-head p{margin:0}#adminPanel .ktb-sales-filters{display:flex;gap:7px;flex-wrap:wrap;margin:16px 0 8px}#adminPanel .ktb-sales-filters button{padding:8px 13px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;color:#334155;cursor:pointer;font:inherit}#adminPanel .ktb-sales-filters button.active{border-color:#1e3a8a;color:#1e3a8a;background:#eff6ff;font-weight:700}#adminPanel .ktb-sales-note{font-size:12px;margin:0 0 10px}#adminPanel .ktb-sales-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:13px 0 18px}#adminPanel .ktb-sales-metric{padding:14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0}#adminPanel .ktb-sales-metric small{display:block;color:#64748b;margin-bottom:8px}#adminPanel .ktb-sales-metric strong{font-size:21px;line-height:1.2;overflow-wrap:anywhere}#adminPanel .ktb-sales-table-head{display:flex;justify-content:space-between;align-items:center;gap:10px}#adminPanel .ktb-sales-table-head h4{margin:0 0 10px}#adminPanel .ktb-sales-table-wrap{overflow-x:auto;border:1px solid #e2e8f0;border-radius:11px}#adminPanel .ktb-sales-table{width:100%;border-collapse:collapse;min-width:720px;font-size:13px}#adminPanel .ktb-sales-table th,#adminPanel .ktb-sales-table td{padding:11px 10px;border-bottom:1px solid #edf2f7;text-align:right;white-space:nowrap}#adminPanel .ktb-sales-table th:first-child,#adminPanel .ktb-sales-table td:first-child{text-align:left;white-space:normal;min-width:150px}#adminPanel .ktb-sales-table th{background:#f8fafc;color:#475569;font-weight:700}#adminPanel .ktb-sales-table tr:last-child td{border-bottom:0}@media(max-width:700px){#adminPanel .ktb-sales-section{padding:12px}#adminPanel .ktb-sales-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}#adminPanel .ktb-sales-metric strong{font-size:19px}}`;
      document.head.appendChild(style);
    }
    section.querySelectorAll('[data-sales-period]').forEach(btn=>btn.addEventListener('click',()=>loadAdminSalesReport(btn.dataset.salesPeriod)));
    $('adminSalesRefresh')?.addEventListener('click',()=>loadAdminSalesReport(adminSalesPeriod));
  }
  async function loadAdminSalesReport(period=adminSalesPeriod){
    if(profile?.role!=='admin'||!db||adminSalesLoading)return;
    ensureAdminSalesReportUI();
    const allowed=new Set(['today','7d','30d','all']);
    adminSalesPeriod=allowed.has(period)?period:'7d';
    const status=$('adminSalesStatus'),metrics=$('adminSalesMetrics'),body=$('adminSalesShopRows');
    if(!status||!metrics||!body)return;
    document.querySelectorAll('#adminSalesReport [data-sales-period]').forEach(btn=>btn.classList.toggle('active',btn.dataset.salesPeriod===adminSalesPeriod));
    adminSalesLoading=true;
    status.textContent='กำลังโหลดข้อมูลยอดขาย...';
    const refresh=$('adminSalesRefresh');if(refresh)refresh.disabled=true;
    const number=v=>Number(v||0).toLocaleString('th-TH');
    const baht=v=>'฿'+Number(v||0).toLocaleString('th-TH',{minimumFractionDigits:2,maximumFractionDigits:2});
    try{
      const {data,error}=await db.rpc('market_admin_sales_report_v1',{p_period:adminSalesPeriod});
      if(error)throw error;
      const report=data&&typeof data==='object'?data:{};
      const s=report.summary||{};
      const cells=[['ยอดขายสำเร็จ',baht(s.sales_total)],['ออเดอร์ทั้งหมด',number(s.total_orders)],['ออเดอร์สำเร็จ',number(s.completed_orders)],['ร้านที่มียอดขาย',number(s.shops_with_sales)]];
      metrics.innerHTML=cells.map(([label,value])=>`<div class="ktb-sales-metric"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`).join('');
      const rows=Array.isArray(report.shops)?report.shops:[];
      body.innerHTML=rows.length?rows.map(r=>`<tr><td>${esc(r.shop_name||'ไม่ระบุชื่อร้าน')}</td><td>${number(r.total_orders)}</td><td>${number(r.completed_orders)}</td><td>${number(r.cancelled_orders)}</td><td>${number(r.in_progress_orders)}</td><td><b>${baht(r.sales_total)}</b></td></tr>`).join(''):'<tr><td colspan="6">ยังไม่มีข้อมูลร้านค้า</td></tr>';
      status.textContent=`${({today:'วันนี้', '7d':'7 วันล่าสุด','30d':'30 วันล่าสุด',all:'ตั้งแต่เริ่มโครงการ'})[adminSalesPeriod]} · ${number(s.cancelled_orders)} ออเดอร์ยกเลิก · ${number(s.refunded_orders)} ออเดอร์คืนเงินสำเร็จ · ${number(s.in_progress_orders)} ออเดอร์กำลังดำเนินการ · ${number(s.checkout_groups)} ครั้งที่สั่งซื้อ (ชุดออเดอร์)`;
    }catch(err){
      status.textContent='โหลดรายงานยอดขายไม่ได้: '+(err?.message||'ไม่ทราบสาเหตุ')+' — ตรวจว่าติดตั้ง RPC market_admin_sales_report_v1 แล้ว';
      metrics.innerHTML='';body.innerHTML='<tr><td colspan="6">รายงานยอดขายยังไม่พร้อม สถิติการใช้งานเว็บไซต์เดิมยังใช้งานได้ตามปกติ</td></tr>';
    }finally{adminSalesLoading=false;if(refresh)refresh.disabled=false;}
  }

  async function loadAnalyticsDashboard(period=analyticsPeriod){
    if(!db||profile?.role!=='admin')return;
    const allowed=new Set(['today','7d','30d','all']);
    analyticsPeriod=allowed.has(period)?period:'7d';
    const cards=$('analyticsCards'),top=$('analyticsTopShops'),caption=$('analyticsPeriodCaption');
    if(cards)cards.innerHTML='<div class="analytics-loading">กำลังโหลดสถิติ...</div>';
    if(top)top.innerHTML='';
    const labels={today:'วันนี้ ตั้งแต่ 00:00 น.', '7d':'7 วันปฏิทินล่าสุด', '30d':'30 วันปฏิทินล่าสุด', all:'สะสมทั้งหมดตั้งแต่เริ่มเก็บข้อมูล'};
    if(caption)caption.textContent=labels[analyticsPeriod]||'';
    try{
      const [{data:summary,error:e1},{data:shopsData,error:e2}]=await Promise.all([
        db.rpc('market_analytics_summary_v2',{p_period:analyticsPeriod}),
        db.rpc('market_analytics_top_shops_v2',{p_period:analyticsPeriod,p_limit:10})
      ]);
      if(e1)throw e1;if(e2)throw e2;
      const rows=summary||[],byType=Object.fromEntries(rows.map(r=>[r.event_type,r]));
      const unique=Math.max(...rows.map(r=>Number(r.unique_sessions||0)),0);
      const metrics=[['ผู้เข้าชมโดยประมาณ (ไม่ซ้ำ)',unique,'sessions'],['จำนวนครั้งที่เปิดเว็บ',Number(byType.page_view?.event_count||0),'page_view'],['เปิดดูร้าน',Number(byType.shop_view?.event_count||0),'shop_view'],['กดนำทาง',Number(byType.navigate_click?.event_count||0),'navigate_click'],['กดโทร',Number(byType.phone_click?.event_count||0),'phone_click'],['คลิกช่องทางสั่งซื้อ',Number(byType.order_click?.event_count||0)+Number(byType.order_lineman_click?.event_count||0)+Number(byType.order_grab_click?.event_count||0)+Number(byType.order_shopee_click?.event_count||0),'order_click']];
      if(cards)cards.innerHTML=metrics.map(([label,value,key])=>`<div class="analytics-card"><small>${esc(label)}</small><strong>${Number(value).toLocaleString('th-TH')}</strong><span>${key==='sessions'?'session โดยประมาณ':'ครั้ง'}</span></div>`).join('');
      if(top)top.innerHTML=(shopsData||[]).length?(shopsData||[]).map((r,i)=>`<div class="analytics-shop-row"><b>${i+1}. ${esc(r.shop_name||'ร้านค้า')}</b><span>${Number(r.view_count||0).toLocaleString('th-TH')} ครั้ง</span></div>`).join(''):'<p class="muted">ยังไม่มีข้อมูลการเปิดดูร้านในช่วงนี้</p>';
      document.querySelectorAll('[data-analytics-period]').forEach(b=>b.classList.toggle('active',b.dataset.analyticsPeriod===analyticsPeriod));
    }catch(err){if(cards)cards.innerHTML=`<div class="analytics-error">ยังโหลดสถิติไม่ได้: ${esc(err.message||'กรุณารัน SQL Analytics V0.5.22.10')}</div>`;}
  }


  let shops = [], shopIndex = [], featuredShops = [], favoriteShops = [], categories = [], promotions = [], reviewStats = {}, favorites = new Set(), currentCategory = 'all', session = null, profile = null, shopSort = 'recommended', shopOnlyOpen = false, shopOnlyPromo = false, shopDeliveryOnly = false, shopTotalCount = 0, shopPage = 0, shopLoading = false;
  let projectDeliveryShopIds = new Set();
  const SHOP_PAGE_SIZE = 10;
  let map, mapMarkers = [], mapMarkerLayer = null, userLocation = null, userMarker = null, userAccuracyCircle = null, mapFilterMode = 'all', mapCategoryFilter = 'all';
  const $ = id => document.getElementById(id);

  const esc = (value='') => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[ch]));
  const link = (value, type) => {
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (type === 'facebook') return `https://facebook.com/${value.replace(/^@/,'')}`;
    if (type === 'line') return `https://line.me/ti/p/~${value.replace(/^@/,'')}`;
    if (type === 'tiktok') return `https://www.tiktok.com/@${value.replace(/^@/,'')}`;
    if (type === 'instagram') return `https://www.instagram.com/${value.replace(/^@/,'').replace(/\/$/,'')}`;
    return `https://${value}`;
  };
  const safeExternalUrl = value => {
    if (!value) return '';
    const v=String(value).trim();
    return /^https?:\/\//i.test(v) ? v : `https://${v}`;
  };
  const showNotice = (text, isError=false) => { const n=$('notice'); n.textContent=text; n.classList.remove('hidden'); n.style.background=isError?'#ffe5e5':'#fff4d7'; };
  const hideNotice = () => $('notice').classList.add('hidden');
  const syncModalBodyState = () => {
    const hasOpenModal = Boolean(document.querySelector('.modal:not(.hidden)'));
    document.body.classList.toggle('market-modal-open', hasOpenModal);
    document.body.style.overflow = hasOpenModal ? 'hidden' : '';
  };
  const openModal = id => {
    const modal=$(id);
    if(!modal)return;
    modal.classList.remove('hidden');
    syncModalBodyState();
  };
  const closeModal = id => {
    const modal=$(id);
    if(!modal)return;
    modal.classList.add('hidden');
    if(id==='installAppModal')document.body.classList.remove('ktb-install-screen-active');
    syncModalBodyState();
  };


  const IMAGE_LIMITS = {
    inputBytes: 20 * 1024 * 1024,
    outputBytes: 450 * 1024,
    maxWidth: 1280,
    maxHeight: 1280,
    quality: 0.84
  };


  function formatFileSize(bytes=0){
    if(bytes<1024)return `${bytes} B`;
    if(bytes<1024*1024)return `${(bytes/1024).toFixed(1)} KB`;
    return `${(bytes/(1024*1024)).toFixed(1)} MB`;
  }

  async function previewPromotionImage(file){
    const preview=$('promotionImagePreview');
    if(!preview)return;
    if(!file||!file.size){
      preview.innerHTML='<small>ยังไม่ได้เลือกรูป</small>';
      return;
    }
    if(!file.type.startsWith('image/')){
      preview.innerHTML='<small>กรุณาเลือกไฟล์รูปภาพเท่านั้น</small>';
      return;
    }
    if(file.size>IMAGE_LIMITS.inputBytes){
      preview.innerHTML=`<small>ไฟล์ ${esc(formatFileSize(file.size))} ใหญ่เกินกำหนด สูงสุด 20 MB</small>`;
      return;
    }
    const url=URL.createObjectURL(file);
    preview.innerHTML=`<img src="${url}" alt="ตัวอย่างรูปโปรโมชั่น"><small>ไฟล์ต้นฉบับ ${esc(formatFileSize(file.size))} • ระบบจะย่อและแปลงเป็น WebP ก่อนอัปโหลดจริง</small>`;
    const img=preview.querySelector('img');
    if(img)img.onload=()=>setTimeout(()=>URL.revokeObjectURL(url),0);
  }

  function loadImageFile(file){
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file);
      const img=new Image();
      img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};
      img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้'));};
      img.src=url;
    });
  }

  function canvasToBlob(canvas,type,quality){
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('บีบอัดรูปภาพไม่สำเร็จ')),type,quality));
  }

  async function compressImage(file,{maxWidth=IMAGE_LIMITS.maxWidth,maxHeight=IMAGE_LIMITS.maxHeight,maxBytes=IMAGE_LIMITS.outputBytes}={}){
    if(!file||!file.size)return null;
    if(!file.type.startsWith('image/'))throw new Error('กรุณาเลือกไฟล์รูปภาพเท่านั้น');
    if(file.size>IMAGE_LIMITS.inputBytes)throw new Error('รูปต้นฉบับต้องมีขนาดไม่เกิน 20 MB');

    const img=await loadImageFile(file);
    const ratio=Math.min(1,maxWidth/img.naturalWidth,maxHeight/img.naturalHeight);
    let width=Math.max(1,Math.round(img.naturalWidth*ratio));
    let height=Math.max(1,Math.round(img.naturalHeight*ratio));
    let quality=0.86;
    let blob=null;

    // R8.8.3: allow more resize passes for high-detail phone photos.
    // Keep lowering resolution instead of rejecting a valid image that is under 20 MB.
    for(let attempt=0;attempt<40;attempt++){
      const canvas=document.createElement('canvas');
      canvas.width=width;
      canvas.height=height;
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx)throw new Error('อุปกรณ์นี้ไม่รองรับการย่อรูป');
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,width,height);
      ctx.drawImage(img,0,0,width,height);
      blob=await canvasToBlob(canvas,'image/webp',quality);

      if(blob.size<=maxBytes)break;

      if(quality>0.48){
        quality=Math.max(0.48,quality-0.06);
      }else{
        const oversize=blob.size/Math.max(1,maxBytes);
        const scale=oversize>2.5?0.68:oversize>1.6?0.76:0.84;
        const nextWidth=Math.max(360,Math.round(width*scale));
        const nextHeight=Math.max(270,Math.round(height*scale));
        if(nextWidth===width&&nextHeight===height)break;
        width=nextWidth;
        height=nextHeight;
        quality=0.76;
      }
    }

    if(!blob||blob.size>maxBytes){
      throw new Error('ไม่สามารถประมวลผลรูปนี้ได้ กรุณาลองใช้ JPG/PNG/WEBP หรือเลือกรูปความละเอียดต่ำลง');
    }

    return new File([blob],`${Date.now()}.webp`,{type:'image/webp'});
  }

  function storagePathFromPublicUrl(url,bucket){
    if(!url)return '';
    const marker=`/storage/v1/object/public/${bucket}/`;
    const i=String(url).indexOf(marker);
    return i>=0?decodeURIComponent(String(url).slice(i+marker.length)):'';
  }

  async function removeStoredImage(url,bucket){
    const path=storagePathFromPublicUrl(url,bucket);
    if(!path)return;
    const {error}=await db.storage.from(bucket).remove([path]);
    if(error)console.warn('ลบรูปเก่าไม่สำเร็จ:',error.message);
  }

  async function cleanupOldShopCoverFiles(currentUrl){
    const currentPath=storagePathFromPublicUrl(currentUrl,'shop-images');
    if(!currentPath)return;
    const slash=currentPath.lastIndexOf('/');
    if(slash<0)return;
    const folder=currentPath.slice(0,slash);
    const currentName=currentPath.slice(slash+1);
    try{
      const {data,error}=await db.storage.from('shop-images').list(folder,{limit:100,sortBy:{column:'created_at',order:'desc'}});
      if(error)throw error;
      const stale=(data||[])
        .filter(item=>item?.name&&item.name!==currentName)
        .map(item=>`${folder}/${item.name}`);
      if(!stale.length)return;
      const {error:removeError}=await db.storage.from('shop-images').remove(stale);
      if(removeError)throw removeError;
    }catch(err){
      console.warn('ล้างไฟล์รูปร้านเก่าที่ค้างไม่สำเร็จ:',err?.message||err);
    }
  }

  async function uploadCompressedImage(file,bucket,pathPrefix,limits={}){
    const compressed=await compressImage(file,limits);
    if(!compressed)return null;
    const path=`${pathPrefix}/${Date.now()}-${crypto.randomUUID()}.webp`;
    const {error}=await db.storage.from(bucket).upload(path,compressed,{upsert:false,contentType:'image/webp',cacheControl:'31536000'});
    if(error)throw error;
    return db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }

  function normalizeLoginPhone(value=''){
    const d=String(value||'').replace(/\D/g,'');
    if(/^0\d{9}$/.test(d))return '+66'+d.slice(1);
    if(/^66\d{9}$/.test(d))return '+'+d;
    return null;
  }
  function phoneLoginEmail(phone=''){
    const p=normalizeLoginPhone(phone);
    return p ? p.slice(1)+'@phone.talad-kratumbaen.invalid' : null;
  }
  function setAuthMethod(method){
    const form=$('authForm'); if(!form)return;
    const phone=method==='phone';
    form.elements.auth_method.value=phone?'phone':'email';
    form.elements.email.required=!phone; form.elements.phone.required=phone;
    $('authEmailLabel').classList.toggle('hidden',phone);
    $('authPhoneLabel').classList.toggle('hidden',!phone);
    $('authPhoneHelp').classList.toggle('hidden',!phone);
    document.querySelectorAll('[data-auth-method]').forEach(b=>b.classList.toggle('active',b.dataset.authMethod===(phone?'phone':'email')));
  }

  function friendlyAuthError(message=''){
    const m=String(message).toLowerCase();
    if(m.includes('invalid login credentials')) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
    if(m.includes('email not confirmed')) return 'กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ';
    if(m.includes('email rate limit exceeded')) return 'ส่งอีเมลถี่เกินไป กรุณารอสักครู่แล้วลองใหม่';
    if(m.includes('user already registered')) return 'อีเมลนี้สมัครสมาชิกแล้ว กรุณาเข้าสู่ระบบหรือกดลืมรหัสผ่าน';
    if(m.includes('password should be')) return 'รหัสผ่านต้องมีอย่างน้อย 6 ตัว';
    if(m.includes('same password')) return 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม';
    if(m.includes('otp expired')||m.includes('token has expired')) return 'ลิงก์หมดอายุ กรุณาขอลิงก์ใหม่';
    return message || 'เกิดข้อผิดพลาด กรุณาลองใหม่';
  }


  const DAYS = [
    ['mon','จันทร์'],['tue','อังคาร'],['wed','พุธ'],['thu','พฤหัสบดี'],
    ['fri','ศุกร์'],['sat','เสาร์'],['sun','อาทิตย์']
  ];

  function renderHoursEditor(){
    const box=$('hoursRows'); if(!box)return;
    box.innerHTML=DAYS.map(([key,label])=>`<div class="hours-row" data-day="${key}"><strong>${label}</strong><label class="check"><input type="checkbox" name="${key}_closed"> ปิด</label><input type="time" name="${key}_open" value="09:00"><input type="time" name="${key}_close" value="20:00"></div>`).join('');
    box.querySelectorAll('input[type=checkbox]').forEach(c=>c.addEventListener('change',()=>c.closest('.hours-row').classList.toggle('closed',c.checked)));
  }

  function readOpeningHours(form){
    const result={};
    DAYS.forEach(([key])=>{result[key]={closed:form.elements[`${key}_closed`].checked,open:form.elements[`${key}_open`].value||'09:00',close:form.elements[`${key}_close`].value||'20:00'};});
    return result;
  }

  function fillOpeningHours(form,hours={}){
    DAYS.forEach(([key])=>{const d=hours?.[key]||{};form.elements[`${key}_closed`].checked=Boolean(d.closed);form.elements[`${key}_open`].value=d.open||'09:00';form.elements[`${key}_close`].value=d.close||'20:00';form.elements[`${key}_closed`].dispatchEvent(new Event('change'));});
  }

  function openState(shop){
    if(shop.temporarily_closed)return {open:false,text:'ปิดชั่วคราว'};
    if(shop.open_24_hours)return {open:true,text:'เปิด 24 ชั่วโมง'};
    const keys=['sun','mon','tue','wed','thu','fri','sat'];
    const now=new Date(), d=shop.opening_hours?.[keys[now.getDay()]];
    if(!d)return {open:null,text:'ยังไม่ระบุเวลา'};
    if(d.closed)return {open:false,text:'วันนี้ปิด'};
    const mins=t=>{const [h,m]=String(t||'00:00').split(':').map(Number);return h*60+m;};
    const current=now.getHours()*60+now.getMinutes(), start=mins(d.open), end=mins(d.close);
    const isOpen=end>=start ? current>=start&&current<end : current>=start||current<end;
    return {open:isOpen,text:isOpen?`เปิดอยู่ • ปิด ${d.close} น.`:`ปิดแล้ว • ${d.open}–${d.close} น.`};
  }

  // R8.8.16: Show only services explicitly selected by the shop owner.
  // This is descriptive information; "delivery" does NOT grant Project Rider access.
  function serviceBadges(s,limit=Infinity){
    const items=[];
    if(s?.delivery)items.push('🚚 เดลิเวอรี');
    if(s?.lineman)items.push('LINE MAN');
    if(s?.grab)items.push('Grab');
    if(s?.shopeefood)items.push('ShopeeFood');
    if(s?.qr_payment)items.push('📱 รับ QR Payment');
    if(s?.card_payment)items.push('💳 รับบัตร');
    if(s?.parking)items.push('🅿️ ที่จอดรถ');
    if(s?.pet_friendly)items.push('🐶 สัตว์เลี้ยงเข้าได้');
    if(s?.wheelchair_accessible)items.push('♿ รถเข็นเข้าได้');
    return items.slice(0,limit).map(x=>`<span class="shop-service-pill">${x}</span>`).join('');
  }

  function shopMarkerType(shop){
    if(shop.featured)return 'featured';
    if(visiblePromotionForShop(shop.id))return 'promo';
    return 'normal';
  }

  function shopMarkerIcon(shop){
    const type=shopMarkerType(shop);
    const badge=type==='featured'?'★':type==='promo'?'PROMO':'';
    return L.divIcon({
      className:'shop-marker-wrapper',
      html:`<div class="shop-map-marker ${type}" aria-label="${esc(shop.name)}"><span class="marker-pin"></span>${badge?`<b>${badge}</b>`:''}</div>`,
      iconSize:[38,48],
      iconAnchor:[19,46],
      popupAnchor:[0,-42]
    });
  }

  function hasShopCoordinates(shop){
    const lat=Number(shop?.latitude), lng=Number(shop?.longitude);
    return Number.isFinite(lat)&&Number.isFinite(lng)&&lat!==0&&lng!==0&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
  }

  function googleMapsTarget(shop){
    if(hasShopCoordinates(shop)){
      return {url:`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${Number(shop.latitude)},${Number(shop.longitude)}`)}`,label:'🧭 นำทาง'};
    }
    const query=[shop?.name,shop?.address,'กระทุ่มแบน สมุทรสาคร'].filter(Boolean).join(' ');
    return query?{url:`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,label:'🔎 ค้นหาใน Google Maps'}:null;
  }

  function markerPopup(shop){
    const category=shop.category?.name||'ร้านค้า';
    const rating=ratingForShop(shop.id);
    const state=openState(shop);
    const promo=visiblePromotionForShop(shop.id);
    const distance=shopDistance(shop);
    const mapsTarget=googleMapsTarget(shop);
    return `<div class="map-shop-popup">
      <div class="map-popup-title">${esc(shop.name)}</div>
      <div class="map-popup-category">${esc(category)}</div>
      ${rating.count?`<div class="map-popup-line">⭐ ${rating.average.toFixed(1)} (${rating.count} รีวิว)</div>`:''}
      <div class="map-popup-line ${state.open===true?'open':state.open===false?'closed':''}">${state.open===true?'🟢':state.open===false?'🔴':'🕒'} ${esc(state.text)}</div>
      ${distance==null?'':`<div class="map-popup-line">📏 ห่าง ${esc(formatDistance(distance))}</div>`}
      ${shop.landmark?`<div class="map-popup-line map-popup-landmark">📍 จุดสังเกต: ${esc(shop.landmark)}</div>`:''}
      ${promo?`<div class="map-popup-promo">🔥 ${esc(promo.discount_text||promo.title||'มีโปรโมชั่น')}</div>`:''}
      <div class="map-popup-actions">
        <button type="button" data-action="details" data-shop-id="${esc(shop.id)}">ดูร้านค้า</button>
        ${mapsTarget?`<a href="${esc(mapsTarget.url)}" target="_blank" rel="noopener noreferrer">${esc(mapsTarget.label)}</a>`:''}
      </div>
    </div>`;
  }

  function renderMapFilters(){
    const box=$('mapFilterBar');
    if(!box)return;
    box.innerHTML=`<button type="button" class="${mapFilterMode==='all'&&mapCategoryFilter==='all'?'active':''}" data-map-filter="all">ทุกร้าน</button>
      <button type="button" class="${mapFilterMode==='featured'?'active':''}" data-map-filter="featured">⭐ ร้านแนะนำ</button>
      <button type="button" class="${mapFilterMode==='promo'?'active':''}" data-map-filter="promo">🔥 มีโปรโมชั่น</button>
      ${categories.map(c=>`<button type="button" class="${mapCategoryFilter===String(c.id)?'active':''}" data-map-category="${esc(c.id)}">${esc(c.icon||'🏪')} ${esc(c.name)}</button>`).join('')}`;
  }

  function filteredMapShops(list){
    return list.filter(shop=>{
      if(mapFilterMode==='featured'&&!shop.featured)return false;
      if(mapFilterMode==='promo'&&!visiblePromotionForShop(shop.id))return false;
      if(mapCategoryFilter!=='all'&&String(shop.category_id)!==String(mapCategoryFilter))return false;
      if(shopDeliveryOnly&&!shopHasDelivery(shop))return false;
      return true;
    });
  }

  function initMaps(){
    const center=[13.6549,100.2639], tiles='https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    map=L.map('map').setView(center,16);
    L.tileLayer(tiles,{attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
    mapMarkerLayer=typeof L.markerClusterGroup==='function'
      ?L.markerClusterGroup({showCoverageOnHover:false,maxClusterRadius:46,spiderfyOnMaxZoom:true})
      :L.layerGroup();
    map.addLayer(mapMarkerLayer);
  }

  async function loadCategories(){
    if(!db){ categories=[{id:'food',name:'อาหาร',icon:'🍜'},{id:'drink',name:'เครื่องดื่ม',icon:'🥤'},{id:'fashion',name:'แฟชั่น',icon:'👕'},{id:'service',name:'บริการ',icon:'🛠'}]; renderCategories(); return; }
    const {data,error}=await db.from('market_categories').select('*').eq('active',true).order('sort_order');
    if(error) throw error;
    categories=data||[]; renderCategories();
  }

  function renderCategories(){
    const box=$('categoryButtons'), select=$('categorySelect');
    box.innerHTML='<button class="active" data-category="all">ทั้งหมด</button>'+categories.map(c=>`<button data-category="${esc(c.id)}">${esc(c.icon||'🏪')} ${esc(c.name)}</button>`).join('');
    select.innerHTML='<option value="">เลือกหมวดหมู่</option>'+categories.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    box.querySelectorAll('button').forEach(btn=>btn.addEventListener('click',async()=>{box.querySelectorAll('button').forEach(x=>x.classList.remove('active'));btn.classList.add('active');currentCategory=btn.dataset.category;await resetShopList({scroll:true});}));
    renderMapFilters();
  }

  async function loadShopIndex(){
    if(!db){ shopIndex=DEMO; return; }
    const [shopResult,accessResult,settingResult]=await Promise.all([
      db.from('market_shops')
        .select('id,name,description,address,landmark,category_id,created_at,featured,latitude,longitude,opening_hours,temporarily_closed,open_24_hours,delivery,lineman,grab,shopeefood,category:market_categories(id,name,icon)')
        .eq('status','approved')
        .order('created_at',{ascending:false}),
      db.from('market_order_shop_access').select('shop_id').eq('enabled',true).limit(5000),
      db.from('market_shop_order_settings').select('shop_id').eq('enabled',true).limit(5000)
    ]);
    if(shopResult.error)throw shopResult.error;
    shopIndex=shopResult.data||[];
    // Deep-link welcome uses the already-loaded public shop index; no extra requests.
    if(document.documentElement.classList.contains('shop-link-pending')){
      const directShopId=new URLSearchParams(location.search).get('shop');
      const directShop=shopIndex.find(s=>String(s.id)===String(directShopId));
      if(directShop?.name)document.body?.setAttribute('data-shop-welcome',`ยินดีต้อนรับสู่ร้าน ${directShop.name}`);
    }
    if(accessResult.error||settingResult.error){
      projectDeliveryShopIds=new Set();
      console.debug('Delivery shop filter fallback:',accessResult.error?.message||settingResult.error?.message);
    }else{
      const allowed=new Set((accessResult.data||[]).map(row=>String(row.shop_id)));
      projectDeliveryShopIds=new Set((settingResult.data||[]).map(row=>String(row.shop_id)).filter(id=>allowed.has(id)));
    }
  }

  function shopHasDelivery(shop){
    return Boolean(
      shop?.delivery||shop?.lineman||shop?.grab||shop?.shopeefood||
      (globalDeliveryEnabled&&projectDeliveryShopIds.has(String(shop?.id||'')))
    );
  }

  window.marketSetDeliveryShopFilter=async enabled=>{
    shopDeliveryOnly=Boolean(enabled);
    await resetShopList({scroll:true});
    return shopDeliveryOnly;
  };

  function orderedShopIndex(){
    const q=$('searchInput')?.value.trim().toLowerCase()||'';
    let list=shopIndex.filter(shop=>{
      if(currentCategory!=='all'&&String(shop.category_id)!==String(currentCategory))return false;
      if(q&&![shop.name,shop.description,shop.address,shop.category?.name].filter(Boolean).join(' ').toLowerCase().includes(q))return false;
      if(shopOnlyOpen&&openState(shop).open!==true)return false;
      if(shopOnlyPromo&&!visiblePromotionForShop(shop.id))return false;
      if(shopDeliveryOnly&&!shopHasDelivery(shop))return false;
      return true;
    });
    list.sort((a,b)=>{
      if(shopDeliveryOnly){
        const aProject=globalDeliveryEnabled&&projectDeliveryShopIds.has(String(a?.id||''));
        const bProject=globalDeliveryEnabled&&projectDeliveryShopIds.has(String(b?.id||''));
        if(aProject!==bProject)return aProject?-1:1;
      }
      const ar=ratingForShop(a.id),br=ratingForShop(b.id);
      if(shopSort==='rating')return (br.average-ar.average)||(br.count-ar.count);
      if(shopSort==='newest')return new Date(b.created_at||0)-new Date(a.created_at||0);
      if(shopSort==='name')return String(a.name||'').localeCompare(String(b.name||''),'th');
      if(shopSort==='distance'){
        const ad=shopDistance(a),bd=shopDistance(b);
        if(ad==null&&bd==null)return 0;
        if(ad==null)return 1;
        if(bd==null)return -1;
        return ad-bd;
      }
      const ap=visiblePromotionForShop(a.id)?1:0,bp=visiblePromotionForShop(b.id)?1:0;
      const as=(a.featured?100:0)+(ap*25)+(ar.average*10)+Math.min(ar.count,20);
      const bs=(b.featured?100:0)+(bp*25)+(br.average*10)+Math.min(br.count,20);
      return bs-as;
    });
    return list;
  }

  async function fetchFullShopsByIds(ids){
    if(!ids.length)return [];
    const {data,error}=await db.from('market_shops')
      .select('*, category:market_categories(id,name,icon)')
      .in('id',ids)
      .eq('status','approved');
    if(error)throw error;
    const byId=new Map((data||[]).map(shop=>[String(shop.id),shop]));
    return ids.map(id=>byId.get(String(id))).filter(Boolean);
  }

  async function loadFeaturedShops(){
    const featured=[...shopIndex].filter(shop=>shop.featured===true).sort((a,b)=>{
      const ar=ratingForShop(a.id),br=ratingForShop(b.id);
      const ap=visiblePromotionForShop(a.id)?1:0,bp=visiblePromotionForShop(b.id)?1:0;
      const as=(ap*25)+(ar.average*10)+Math.min(ar.count,20);
      const bs=(bp*25)+(br.average*10)+Math.min(br.count,20);
      return bs-as;
    });
    const ids=featured.slice(0,10).map(shop=>shop.id);
    featuredShops=db?await fetchFullShopsByIds(ids):DEMO.filter(shop=>shop.featured===true).slice(0,10);
    renderRecommended();
  }

  async function loadPublicShops({reset=false,page=null,scroll=false}={}){
    if(!db){
      shops=DEMO; shopIndex=DEMO; shopTotalCount=DEMO.length; shopPage=0;
      showNotice('กำลังแสดงข้อมูลตัวอย่าง — กรุณาใส่ Supabase URL และ Anon Key ใน config.js');
      renderShops(); renderRecommended(); return;
    }
    if(shopLoading)return;
    shopLoading=true;
    try{
      if(reset) shopPage=0;
      if(Number.isInteger(page)) shopPage=Math.max(0,page);

      const ordered=orderedShopIndex();
      shopTotalCount=ordered.length;
      const totalPages=Math.max(1,Math.ceil(shopTotalCount/SHOP_PAGE_SIZE));
      if(shopPage>=totalPages) shopPage=Math.max(0,totalPages-1);

      const start=shopPage*SHOP_PAGE_SIZE;
      const pageIds=ordered.slice(start,start+SHOP_PAGE_SIZE).map(shop=>shop.id);
      shops=pageIds.length?await fetchFullShopsByIds(pageIds):[];

      hideNotice();
      renderShops();
      await loadFeaturedShops();
      if(scroll) scrollToShopList();
    }finally{
      shopLoading=false;
    }
  }

  function scrollToShopList(){
    const target=document.getElementById('shopResultsSection')||document.getElementById('shopGrid');
    if(!target)return;
    const top=target.getBoundingClientRect().top+window.scrollY-84;
    window.scrollTo({top:Math.max(0,top),behavior:'smooth'});
  }

  async function goToShopPage(page){
    const totalPages=Math.max(1,Math.ceil(shopTotalCount/SHOP_PAGE_SIZE));
    const next=Math.min(Math.max(0,page),totalPages-1);
    if(next===shopPage||shopLoading)return;
    await loadPublicShops({page:next,scroll:true});
  }

  async function getFullShop(shopId){
    const id=String(shopId);
    const cached=[...shops,...featuredShops,...favoriteShops].find(shop=>String(shop.id)===id);
    if(cached)return cached;
    if(!db)return DEMO.find(shop=>String(shop.id)===id)||null;
    const {data,error}=await db.from('market_shops').select('*, category:market_categories(id,name,icon)').eq('id',shopId).eq('status','approved').maybeSingle();
    if(error)throw error;
    return data||null;
  }


  function formatThaiDate(value){
    if(!value)return '';
    return new Intl.DateTimeFormat('th-TH',{day:'numeric',month:'short',year:'numeric'}).format(new Date(value));
  }

  function formatThaiDateTime(value){
    if(!value)return '';
    return new Intl.DateTimeFormat('th-TH',{
      day:'numeric',month:'short',year:'numeric',
      hour:'2-digit',minute:'2-digit',hour12:false
    }).format(new Date(value)).replace(',', ' เวลา')+' น.';
  }

  function promotionState(p){
    const now=new Date();
    const start=p.starts_at?new Date(p.starts_at):null;
    const end=p.ends_at?new Date(p.ends_at):null;
    if(p.active===false)return 'inactive';
    if(end&&end<now)return 'expired';
    if(start&&start>now)return 'upcoming';
    return 'active';
  }

  function activePromotionForShop(shopId){
    return promotions.find(p=>p.shop_id===shopId&&promotionState(p)==='active');
  }

  function visiblePromotionForShop(shopId){
    const current=promotions.find(p=>p.shop_id===shopId&&promotionState(p)==='active');
    if(current)return current;
    return promotions.find(p=>p.shop_id===shopId&&promotionState(p)==='upcoming');
  }

  function promotionTimingText(p){
    const state=promotionState(p);
    if(state==='upcoming')return p.starts_at?`เริ่ม ${formatThaiDateTime(p.starts_at)}`:'กำลังจะเริ่มเร็ว ๆ นี้';
    if(p.ends_at)return `ใช้ได้ถึง ${formatThaiDateTime(p.ends_at)}`;
    return p.starts_at?`เริ่มใช้ ${formatThaiDateTime(p.starts_at)}`:'กำลังใช้งาน';
  }


  function promotionInterval(p){
    const start=p.starts_at?new Date(p.starts_at).getTime():Date.now();
    const end=p.ends_at?new Date(p.ends_at).getTime():Number.POSITIVE_INFINITY;
    return {start,end};
  }

  function exceedsThreeConcurrent(existing,newPromo){
    const promos=[...existing.filter(p=>p.active!==false),newPromo];
    const points=[];
    promos.forEach(p=>{
      const {start,end}=promotionInterval(p);
      points.push([start,1]);
      if(Number.isFinite(end))points.push([end+1,-1]);
    });
    points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    let concurrent=0;
    for(const [,delta] of points){
      concurrent+=delta;
      if(concurrent>3)return true;
    }
    return false;
  }

  function ownerPromotionStateText(p){
    const state=promotionState(p);
    if(state==='active')return 'กำลังใช้งาน';
    if(state==='upcoming')return 'กำลังจะเริ่ม';
    if(state==='expired')return 'หมดอายุแล้ว';
    return 'ปิดใช้งาน';
  }

  function ratingForShop(shopId){
    return reviewStats[shopId]||{average:0,count:0};
  }

  function stars(value){
    const rounded=Math.round(Number(value)||0);
    return '★'.repeat(rounded)+'☆'.repeat(Math.max(0,5-rounded));
  }

  async function loadPromotions(){
    if(!db){promotions=[];renderPromotions();return;}
    const {data,error}=await db
      .from('market_promotions')
      .select('*, shop:market_shops(id,name,cover_url,status)')
      .eq('active',true)
      .order('featured',{ascending:false})
      .order('created_at',{ascending:false});
    if(error){
      console.warn('Promotions are not ready:',error.message);
      promotions=[];
    }else{
      promotions=(data||[])
        .filter(p=>p.shop?.status==='approved'&&promotionState(p)!=='expired'&&promotionState(p)!=='inactive')
        .sort((a,b)=>{
          const order={active:0,upcoming:1};
          const stateDiff=(order[promotionState(a)]??9)-(order[promotionState(b)]??9);
          if(stateDiff)return stateDiff;
          if(promotionState(a)==='upcoming')return new Date(a.starts_at||0)-new Date(b.starts_at||0);
          return Number(Boolean(b.featured))-Number(Boolean(a.featured));
        });
    }
    renderPromotions();
    renderRecommended();
  }

  async function loadReviewStats(){
    if(!db){reviewStats={};return;}
    const rpc=await db.rpc('market_public_review_stats');
    if(!rpc.error){
      reviewStats={};
      (Array.isArray(rpc.data)?rpc.data:(rpc.data||[])).forEach(r=>{
        reviewStats[String(r.shop_id)]={average:Number(r.average)||0,count:Number(r.count)||0};
      });
      return;
    }
    console.warn('market_public_review_stats fallback:',rpc.error.message);
    const {data,error}=await db.from('market_reviews').select('shop_id,rating').eq('status','approved');
    if(error){console.warn('Reviews are not ready:',error.message);reviewStats={};return;}
    const grouped={};
    (data||[]).forEach(r=>{grouped[r.shop_id] ||= {sum:0,count:0};grouped[r.shop_id].sum+=Number(r.rating)||0;grouped[r.shop_id].count+=1;});
    reviewStats={};
    Object.entries(grouped).forEach(([shopId,v])=>{reviewStats[shopId]={average:v.count?v.sum/v.count:0,count:v.count};});
  }

  function promotionCard(p){
    const shopName=p.shop?.name||'ร้านค้าในตลาด';
    const image=p.image_url||p.shop?.cover_url;
    const state=promotionState(p);
    const dateText=promotionTimingText(p);
    return `<article class="promo-card ${state==='upcoming'?'upcoming':''}" data-shop-id="${esc(p.shop_id)}">
      <div class="promo-image">${image?`<img src="${esc(image)}" alt="${esc(p.title)}" loading="lazy">`:'<span>🔥</span>'}
        ${p.discount_text?`<b>${esc(p.discount_text)}</b>`:''}
        ${state==='upcoming'?'<i class="promo-status">เร็ว ๆ นี้</i>':'<i class="promo-status active">กำลังใช้ได้</i>'}
      </div>
      <div class="promo-body">
        <small>${esc(shopName)}</small>
        <h3>${esc(p.title)}</h3>
        <p>${esc(p.description||'โปรโมชั่นพิเศษจากร้านค้าในตลาดกระทุ่มแบน')}</p>
        <div class="promo-foot"><span>⏰ ${esc(dateText)}</span><div class="promo-action-row"><button data-action="promo-details" data-promotion-id="${esc(p.id)}" data-shop-id="${esc(p.shop_id)}">ดูรายละเอียด</button><button data-action="details" data-shop-id="${esc(p.shop_id)}">ดูร้าน</button></div></div>
      </div>
    </article>`;
  }

  function renderPromotions(){
    const box=$('promotionGrid');
    if(!box)return;
    const featured=promotions.slice(0,6);
    box.innerHTML=featured.length
      ? featured.map(promotionCard).join('')
      : '<div class="empty-inline">ยังไม่มีโปรโมชั่นที่เปิดใช้งาน</div>';

    const allBtn=$('showAllPromotionsBtn');
    if(allBtn){
      allBtn.classList.toggle('hidden',promotions.length<=6);
      allBtn.textContent=`ดูโปรโมชั่นทั้งหมด (${promotions.length})`;
    }
    setupPromotionSwipeHint(featured.length);
  }

  function setupPromotionSwipeHint(count){
    const grid=$('promotionGrid'),hint=$('promotionSwipeHint'),dots=$('promotionDots');
    if(!grid||!hint||!dots)return;
    const mobile=window.matchMedia?.('(max-width:760px)')?.matches;
    const show=Boolean(mobile&&count>1);
    hint.classList.toggle('hidden',!show);
    if(!show){dots.innerHTML='';return;}
    dots.innerHTML=Array.from({length:count},(_,i)=>`<i class="${i===0?'active':''}" aria-hidden="true"></i>`).join('');
    const update=()=>{
      const cards=Array.from(grid.querySelectorAll('.promo-card'));
      if(!cards.length)return;
      const center=grid.scrollLeft+grid.clientWidth/2;
      let active=0,best=Infinity;
      cards.forEach((card,i)=>{
        const c=card.offsetLeft+card.offsetWidth/2;
        const d=Math.abs(c-center);
        if(d<best){best=d;active=i;}
      });
      dots.querySelectorAll('i').forEach((dot,i)=>dot.classList.toggle('active',i===active));
      if(grid.scrollLeft>12)hint.classList.add('has-swiped');
    };
    grid.onscroll=update;
    requestAnimationFrame(update);
  }

  function openAllPromotions(){
    const grid=$('allPromotionsGrid');
    const count=$('allPromotionsCount');
    if(!grid)return;
    grid.innerHTML=promotions.length
      ? promotions.map(promotionCard).join('')
      : '<div class="empty-inline">ยังไม่มีโปรโมชั่นที่เปิดใช้งาน</div>';
    if(count)count.textContent=`ทั้งหมด ${promotions.length} โปรโมชั่น`;
    openModal('allPromotionsModal');
  }

  function openPromotionDetails(promotionId){
    const p=promotions.find(item=>String(item.id)===String(promotionId));
    if(!p)return alert('ไม่พบข้อมูลโปรโมชั่นนี้');
    const shop=[...shops,...featuredShops,...favoriteShops].find(s=>String(s.id)===String(p.shop_id))||p.shop||{};
    const image=p.image_url||shop.cover_url||'';
    const state=promotionState(p);
    const stateText=state==='active'?'กำลังใช้ได้':state==='upcoming'?'เร็ว ๆ นี้':state==='expired'?'หมดอายุ':'ปิดใช้งาน';
    $('promotionDetailTitle').textContent=p.title||'รายละเอียดโปรโมชั่น';
    $('promotionDetailBody').innerHTML=`
      ${image?`<img class="promotion-detail-image" src="${esc(image)}" alt="${esc(p.title||'โปรโมชั่น')}" loading="lazy">`:''}
      <div class="promotion-detail-status ${esc(state)}">${esc(stateText)}</div>
      ${p.discount_text?`<div class="promotion-detail-discount">${esc(p.discount_text)}</div>`:''}
      <p class="promotion-detail-shop">ร้าน: <b>${esc(shop.name||'ร้านค้าในตลาด')}</b></p>
      <p class="promotion-detail-description">${esc(p.description||'ไม่มีรายละเอียดเพิ่มเติม')}</p>
      <p class="promotion-detail-time">⏰ ${esc(promotionTimingText(p))}</p>
      <div class="promotion-detail-actions">
        <button type="button" class="primary" data-action="details" data-shop-id="${esc(p.shop_id)}">ดูร้านค้า</button>
      </div>`;
    openModal('promotionDetailModal');
  }

  function recommendedShops(){
    return featuredShops.slice(0,10);
  }

  function isFavorite(shopId){ return favorites.has(String(shopId)); }

  function favoriteButton(shopId, extraClass=''){
    const active=isFavorite(shopId);
    return `<button type="button" class="favorite-btn ${active?'active':''} ${extraClass}" data-action="favorite" data-shop-id="${esc(shopId)}" aria-pressed="${active}" title="${active?'ยกเลิกร้านชื่นชอบ':'เพิ่มเป็นร้านชื่นชอบ'}">${active?'❤️':'♡'} <span>${active?'ชื่นชอบแล้ว':'ร้านชื่นชอบ'}</span></button>`;
  }

  async function loadFavorites(){
    favorites=new Set();
    if(!db||!session){ renderFavoriteList(); return; }
    const {data,error}=await db.from('market_favorites').select('shop_id').eq('user_id',session.user.id);
    if(error){ console.warn('โหลดร้านชื่นชอบไม่สำเร็จ:',error.message); return; }
    favorites=new Set((data||[]).map(x=>String(x.shop_id)));
    const ids=[...favorites];
    favoriteShops=ids.length?await fetchFullShopsByIds(ids):[];
    renderFavoriteList();
  }

  async function toggleFavorite(shopId){
    if(!session){ alert('กรุณาเข้าสู่ระบบก่อนบันทึกร้านชื่นชอบ'); openModal('authModal'); return; }
    if(!db)return alert('ยังไม่ได้ตั้งค่า Supabase');
    const id=String(shopId), active=isFavorite(id);
    if(active){
      const {error}=await db.from('market_favorites').delete().eq('user_id',session.user.id).eq('shop_id',id);
      if(error)return alert('ยกเลิกร้านชื่นชอบไม่สำเร็จ: '+error.message);
      favorites.delete(id);
    }else{
      const {error}=await db.from('market_favorites').insert({user_id:session.user.id,shop_id:id,mission_touched_at:new Date().toISOString()});
      if(error)return alert('บันทึกร้านชื่นชอบไม่สำเร็จ: '+error.message);
      favorites.add(id);
    }
    favoriteShops=[...favorites].length?await fetchFullShopsByIds([...favorites]):[];
    missionProgressCache=null;refreshMissionNav().catch(()=>{});
    renderShops(); renderRecommended(); renderFavoriteList();
    const detailShopId=$('reviewShopId')?.value;
    if(detailShopId===id){ const holder=$('detailFavoriteHolder'); if(holder)holder.innerHTML=favoriteButton(id,'detail-favorite'); }
  }

  function renderFavoriteList(){
    const box=$('favoriteGrid'), count=$('favoriteCount');
    if(!box)return;
    if(!session){ box.innerHTML='<div class="empty-inline">กรุณาเข้าสู่ระบบเพื่อดูร้านชื่นชอบของคุณ</div>'; if(count)count.textContent=''; return; }
    const list=favoriteShops.filter(s=>isFavorite(s.id));
    box.innerHTML=list.length?list.map(s=>shopCard(s)).join(''):'<div class="empty-inline">ยังไม่มีร้านชื่นชอบ กด ♡ ที่ร้านที่คุณชอบได้เลย</div>';
    if(count)count.textContent=`${list.length} ร้าน`;
  }

  function openFavorites(){
    if(!session){ alert('กรุณาเข้าสู่ระบบก่อนดูร้านชื่นชอบ'); openModal('authModal'); return; }
    renderFavoriteList(); openModal('favoritesModal');
  }

  function recommendedCompactCard(s){
    const rating=ratingForShop(s.id);
    const cover=s.cover_url?`<img src="${esc(s.cover_url)}" alt="${esc(s.name)}" loading="lazy" onerror="this.remove()">`:'';
    return `<article class="recommended-compact-card" data-id="${esc(s.id)}">
      <div class="recommended-compact-image">${cover}</div>
      <div class="recommended-compact-body">
        <h3>${esc(s.name)}</h3>
        <div class="rating-line">
          <span>${stars(rating.average)}</span>
          <b>${rating.count?rating.average.toFixed(1):'ใหม่'}</b>
          <small>${rating.count?`${rating.count} รีวิว`:'ยังไม่มีรีวิว'}</small>
        </div>
        ${serviceBadges(s,2)?`<div class="service-badges recommended-shop-services" aria-label="บริการของร้าน">${serviceBadges(s,2)}</div>`:''}
        <button type="button" class="recommended-detail-btn" data-action="details" data-shop-id="${esc(s.id)}">รายละเอียดเพิ่มเติม</button>
      </div>
    </article>`;
  }

  function renderRecommended(){
    const box=$('recommendedGrid');
    if(!box)return;
    const list=recommendedShops();
    box.innerHTML=list.length?list.map(s=>recommendedCompactCard(s)).join(''):'<div class="empty-inline">ยังไม่มีร้านแนะนำ</div>';
    setupRecommendedSwipeHint(list.length);
  }

  function setupRecommendedSwipeHint(count){
    const grid=$('recommendedGrid'),hint=$('recommendedSwipeHint'),dots=$('recommendedDots');
    if(!grid||!hint||!dots)return;
    const mobile=window.matchMedia?.('(max-width:760px)')?.matches;
    const show=Boolean(mobile&&count>1);
    hint.classList.toggle('hidden',!show);
    if(!show){dots.innerHTML='';return;}
    dots.innerHTML=Array.from({length:count},(_,i)=>`<i class="${i===0?'active':''}" aria-hidden="true"></i>`).join('');
    const update=()=>{
      const cards=Array.from(grid.querySelectorAll('.recommended-compact-card'));
      if(!cards.length)return;
      const center=grid.scrollLeft+grid.clientWidth/2;
      let active=0,best=Infinity;
      cards.forEach((card,i)=>{
        const c=card.offsetLeft+card.offsetWidth/2;
        const d=Math.abs(c-center);
        if(d<best){best=d;active=i;}
      });
      dots.querySelectorAll('i').forEach((dot,i)=>dot.classList.toggle('active',i===active));
      if(grid.scrollLeft>12)hint.classList.add('has-swiped');
    };
    grid.onscroll=update;
    requestAnimationFrame(update);
  }


  let missionRewardCache=null;
  async function loadMissionReward(force=false){
    if(!db)return null;
    if(missionRewardCache&&!force)return missionRewardCache;
    try{
      const {data,error}=await db.from('market_mission_settings').select('mission_active,reward_title,reward_detail,claim_note,reward_active,reward_claim_until,updated_at,coupon_id,current_round,round_started_at').eq('mission_key','mission_v1').maybeSingle();
      if(error)throw error;
      const result=data||{mission_active:true,reward_title:'',reward_detail:'',claim_note:'',reward_active:false,reward_claim_until:null,coupon_id:null,current_round:1,round_started_at:null};
      if(result.coupon_id){
        const {data:coupon}=await db.rpc('market_coupon_get',{p_coupon_id:result.coupon_id});
        result.coupon=coupon&&typeof coupon==='object'?coupon:null;
      }
      return missionRewardCache=result;
    }catch(_e){return missionRewardCache={mission_active:true,reward_title:'',reward_detail:'',claim_note:'',reward_active:false,reward_claim_until:null,coupon_id:null,coupon:null,current_round:1,round_started_at:null};}
  }
  function missionRewardHtml(reward,allDone=false){
    if(!reward?.reward_active||!reward?.reward_title)return '';
    return `<div class="mission-reward ${allDone?'earned':''}"><div class="mission-reward-icon">🎁</div><div><small>${allDone?'รางวัลของคุณ':'รางวัลเมื่อทำครบ'}</small><b>${esc(reward.reward_title)}</b>${reward.reward_detail?`<p>${esc(reward.reward_detail)}</p>`:''}${allDone&&reward.claim_note?`<em>วิธีรับ: ${esc(reward.claim_note)}</em>`:''}</div></div>`;
  }

  function missionRewardClaimExpired(settings){
    if(!settings?.reward_claim_until)return false;
    const t=new Date(settings.reward_claim_until).getTime();
    return Number.isFinite(t)&&Date.now()>t;
  }
  function missionAvailable(settings){
    return settings?.mission_active!==false&&!missionRewardClaimExpired(settings);
  }
  async function loadMissionRewardAdmin(){
    if(profile?.role!=='admin')return;
    const form=$('missionRewardForm');if(!form)return;
    ensureMissionCouponAdminUI();
    ensureMissionRoundAdminUI();
    const r=await loadMissionReward(true);
    form.elements.mission_active.checked=r?.mission_active!==false;
    form.elements.reward_title.value=r?.reward_title||'';
    form.elements.reward_detail.value=r?.reward_detail||'';
    form.elements.claim_note.value=r?.claim_note||'';
    form.elements.reward_active.checked=Boolean(r?.reward_active);
    if(form.elements.reward_claim_until)form.elements.reward_claim_until.value=toLocalDateTimeInput(r?.reward_claim_until);
    await fillMissionCouponShopOptions(r?.coupon?.shop_id||'');
    if(form.elements.mission_coupon_active)form.elements.mission_coupon_active.checked=Boolean(r?.coupon?.active);
    if(form.elements.mission_coupon_discount_type)form.elements.mission_coupon_discount_type.value=r?.coupon?.discount_type||'fixed';
    if(form.elements.mission_coupon_discount_value)form.elements.mission_coupon_discount_value.value=r?.coupon?.discount_value??'';
    if(form.elements.mission_coupon_min_spend)form.elements.mission_coupon_min_spend.value=r?.coupon?.min_spend??0;
    if(form.elements.mission_coupon_max_discount)form.elements.mission_coupon_max_discount.value=r?.coupon?.max_discount??'';
    if(form.elements.mission_coupon_channel)form.elements.mission_coupon_channel.value=r?.coupon?.channel||'both';
    if(form.elements.mission_coupon_ends_at)form.elements.mission_coupon_ends_at.value=toLocalDateTimeInput(r?.coupon?.ends_at);
    const st=$('missionRewardAdminStatus');if(st)st.textContent=r?.updated_at?`อัปเดตล่าสุด ${new Date(r.updated_at).toLocaleString('th-TH')}`:'ยังไม่ได้ตั้งรางวัล';
    const roundNo=$('missionCurrentRoundNo');if(roundNo)roundNo.textContent=String(r?.current_round||1);
    const roundStarted=$('missionCurrentRoundStarted');if(roundStarted){const d=r?.round_started_at?new Date(r.round_started_at):null;roundStarted.textContent=(!d||Number(r?.current_round||1)<=1&&d.getFullYear()<=2000)?'ระบบเดิม (ยังไม่เคยเปิดรอบใหม่)':d.toLocaleString('th-TH');}
  }
  function missionAdminPayload(f){
    const couponActive=Boolean(f.elements.mission_coupon_active?.checked);
    return {
      couponActive,
      payload:{p_mission_active:f.elements.mission_active.checked,p_reward_title:f.elements.reward_title.value.trim(),p_reward_detail:f.elements.reward_detail.value.trim(),p_claim_note:f.elements.claim_note.value.trim(),p_reward_active:f.elements.reward_active.checked,p_reward_claim_until:f.elements.reward_claim_until?.value?new Date(f.elements.reward_claim_until.value).toISOString():null,
        p_coupon_active:couponActive,p_coupon_shop_id:f.elements.mission_coupon_shop_id?.value||null,p_coupon_discount_type:f.elements.mission_coupon_discount_type?.value||'fixed',p_coupon_discount_value:Number(f.elements.mission_coupon_discount_value?.value||0),p_coupon_min_spend:Number(f.elements.mission_coupon_min_spend?.value||0),p_coupon_max_discount:f.elements.mission_coupon_max_discount?.value?Number(f.elements.mission_coupon_max_discount.value):null,p_coupon_channel:f.elements.mission_coupon_channel?.value||'both',p_coupon_ends_at:f.elements.mission_coupon_ends_at?.value?new Date(f.elements.mission_coupon_ends_at.value).toISOString():null}
    };
  }
  function validateMissionAdminPayload(payload,couponActive){
    if(payload.p_reward_active&&!payload.p_reward_title){alert('กรุณาระบุชื่อรางวัลก่อนเปิดใช้งาน');return false;}
    if(couponActive&&!payload.p_coupon_shop_id){alert('กรุณาเลือกร้านสำหรับคูปอง Mission');return false;}
    if(couponActive&&(!Number.isFinite(payload.p_coupon_discount_value)||payload.p_coupon_discount_value<=0)){alert('กรุณาระบุส่วนลดคูปองให้มากกว่า 0');return false;}
    return true;
  }
  async function saveMissionReward(ev){
    ev.preventDefault();if(!db||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    const f=ev.currentTarget,btn=f.querySelector('button[type="submit"]');
    const {payload,couponActive}=missionAdminPayload(f);
    if(!validateMissionAdminPayload(payload,couponActive))return;
    if(btn){btn.disabled=true;btn.textContent='กำลังบันทึก...';}
    try{const {error}=await db.rpc('market_admin_set_mission_reward',payload);if(error)throw error;missionRewardCache=null;missionProgressCache=null;await loadMissionRewardAdmin();await refreshMissionNav();if(!f.elements.mission_active.checked){closeModal('missionModal');closeModal('missionWelcomeModal');}alert('บันทึก / ขยายเวลา Mission รอบเดิมแล้ว ความคืบหน้าของผู้ใช้ไม่ถูกรีเซ็ต');}
    catch(err){alert('บันทึกรางวัลไม่สำเร็จ: '+(err.message||err));}
    finally{if(btn){btn.disabled=false;btn.textContent='💾 บันทึก / ขยายเวลาเดิม';}}
  }
  async function startNewMissionRound(){
    if(!db||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    const f=$('missionRewardForm');if(!f)return;
    const {payload,couponActive}=missionAdminPayload(f);
    if(!validateMissionAdminPayload(payload,couponActive))return;
    const current=Number((await loadMissionReward(true))?.current_round||1);
    if(!confirm(`เปิด Mission รอบใหม่จากค่าที่กรอกอยู่ใช่หรือไม่?\n\n• รอบปัจจุบัน ${current} จะสิ้นสุดการนับความคืบหน้า\n• ผู้ใช้ทุกคนเริ่มภารกิจใหม่ตั้งแต่ 0/${MISSION_V1.length}\n• ประวัติเดิมและคูปองที่ได้รับไปแล้วจะไม่ถูกลบ`))return;
    const btn=$('startNewMissionRoundBtn');if(btn){btn.disabled=true;btn.textContent='กำลังเปิดรอบใหม่...';}
    try{
      const {data,error}=await db.rpc('market_admin_start_new_mission_round',payload);if(error)throw error;
      missionRewardCache=null;missionProgressCache=null;
      await loadMissionRewardAdmin();await refreshMissionNav();
      closeModal('missionModal');
      alert(`เปิด Mission รอบ ${data?.round_no||current+1} แล้ว\nผู้ใช้จะเริ่มนับภารกิจใหม่ตั้งแต่ตอนนี้`);
    }catch(err){alert('เปิด Mission รอบใหม่ไม่สำเร็จ: '+(err.message||err));}
    finally{if(btn){btn.disabled=false;btn.textContent='🔄 เปิด Mission รอบใหม่';}}
  }


  const MISSION_V1=[
    {id:'explorer',icon:'🔍',title:'นักสำรวจตลาด',detail:'เปิดดูรายละเอียดร้านไม่ซ้ำกัน 5 ร้าน',goal:5},
    {id:'favorite',icon:'❤️',title:'ร้านที่ถูกใจ',detail:'เพิ่มร้านชื่นชอบ 3 ร้าน',goal:3},
    {id:'review',icon:'⭐',title:'เสียงจากลูกค้า',detail:'รีวิวร้านค้า 1 ร้าน',goal:1},
    {id:'buyer',icon:'🛍️',title:'อุดหนุนร้านในชุมชน',detail:'มีออเดอร์สำเร็จ 5 ออเดอร์',goal:5}
  ];
  let missionProgressCache=null;
  async function recordMissionShopView(shopId){
    if(!db||!session||!shopId)return;
    try{await db.from('market_mission_shop_views').upsert({user_id:session.user.id,shop_id:shopId,last_viewed_at:new Date().toISOString()},{onConflict:'user_id,shop_id'});missionProgressCache=null;refreshMissionNav().catch(()=>{});}catch(_e){}
  }
  async function loadMissionProgress(force=false){
    if(!session||!db)return null;
    if(missionProgressCache&&!force)return missionProgressCache;
    const {data,error}=await db.rpc('market_mission_current_progress');
    if(error)throw error;
    const raw=(data&&typeof data==='object')?data:{};
    const values={explorer:Number(raw.explorer||0),favorite:Number(raw.favorite||0),review:Number(raw.review||0),buyer:Number(raw.buyer||0)};
    const items=MISSION_V1.map(m=>({...m,value:Math.min(values[m.id]||0,m.goal),done:(values[m.id]||0)>=m.goal}));
    return missionProgressCache={items,done:items.filter(x=>x.done).length,total:items.length,allDone:items.every(x=>x.done),roundNo:Number(raw.round_no||1),roundStartedAt:raw.round_started_at||null};
  }

  async function refreshMissionNav(){
    const btn=$('missionBtn'),count=$('missionNavCount');if(!btn)return;
    if(!session){btn.classList.add('hidden');if(count)count.textContent='';return;}
    try{
      const settings=await loadMissionReward(true);
      const active=missionAvailable(settings);
      btn.classList.toggle('hidden',!active);
      if(!active){if(count)count.textContent='';return;}
      const p=await loadMissionProgress(true);if(count)count.textContent=p?`${p.done}/${p.total}`:'';
    }catch(_e){btn.classList.add('hidden');if(count)count.textContent='';}
  }
  async function showMissionWelcomeOncePerRound(){
    const modal=$('missionWelcomeModal');
    if(!modal)return;
    const settings=await loadMissionReward(true);
    if(!missionAvailable(settings))return;
    const roundNo=Number(settings?.current_round||1);
    const storageKey=`market_mission_welcome_seen_round_${roundNo}`;
    try{if(localStorage.getItem(storageKey)==='1')return;}catch(_e){}
    setTimeout(()=>{
      const anotherOpen=[...document.querySelectorAll('.modal:not(.hidden)')].some(x=>x.id!=='missionWelcomeModal');
      if(anotherOpen)return;
      const roundLabel=$('missionWelcomeRoundLabel');if(roundLabel)roundLabel.textContent=`MISSION รอบ ${roundNo}`;
      openModal('missionWelcomeModal');
      try{localStorage.setItem(storageKey,'1');}catch(_e){}
    },1400);
  }


  async function openMission(){
    const settings=await loadMissionReward(true);
    if(settings?.mission_active===false)return alert('ขณะนี้ Mission ยังไม่ได้เปิดใช้งาน');
    if(missionRewardClaimExpired(settings))return alert('Mission นี้สิ้นสุดระยะเวลารับรางวัลแล้ว');
    if(!session){openModal('authModal');return alert('กรุณาเข้าสู่ระบบก่อนทำ Mission');}
    const box=$('missionContent');openModal('missionModal');if(box)box.innerHTML='<h2>🎯 Mission กระทุ่มแบน</h2><p>กำลังตรวจสอบความคืบหน้า...</p>';
    try{const [p,reward]=await Promise.all([loadMissionProgress(true),loadMissionReward(true)]);let missionCouponClaimed=false;if(p.allDone&&db){try{const {data,error}=await db.rpc('market_sync_mission_coupon_claim');if(error)throw error;missionCouponClaimed=Boolean(data?.claimed);}catch(syncErr){console.warn('mission coupon sync skipped',syncErr);}}const percent=Math.round(p.done/p.total*100);
      box.innerHTML=`<div class="mission-head"><div><span class="eyebrow red">MISSION รอบ ${p.roundNo||reward?.current_round||1}</span><h2>🎯 Mission กระทุ่มแบน</h2><p>ลองใช้ฟังก์ชันต่าง ๆ ของตลาดให้ครบ ${p.total} ภารกิจ</p></div><strong class="mission-score">${p.done}/${p.total}</strong></div>${missionRewardHtml(reward,p.allDone)}<div class="mission-progress"><span style="width:${percent}%"></span></div><div class="mission-list">${p.items.map(m=>`<article class="mission-item ${m.done?'done':''}"><div class="mission-icon">${m.done?'✅':m.icon}</div><div class="mission-copy"><b>${esc(m.title)}</b><small>${esc(m.detail)}</small><div class="mission-mini-progress"><span style="width:${Math.min(100,Math.round(m.value/m.goal*100))}%"></span></div></div><strong>${m.value}/${m.goal}</strong></article>`).join('')}</div>${p.allDone?`<div class="mission-complete">🎉 Mission สำเร็จครบแล้ว!<small>${missionCouponClaimed?'คูปองรางวัลถูกเก็บไว้ใน “คูปองของฉัน” อัตโนมัติแล้ว':reward?.reward_active&&reward?.reward_title?'คุณได้รับสิทธิ์รางวัลตามที่แสดงด้านบน':'ขณะนี้ Admin ยังไม่ได้เปิดรางวัลสำหรับ Mission นี้'}</small>${missionCouponClaimed?'<button type="button" id="openMissionCouponWalletBtn" class="primary" style="margin-top:10px">🎟️ เปิดคูปองของฉัน</button>':''}</div>`:'<div class="mission-note">ระบบตรวจ Mission ให้อัตโนมัติ ไม่ต้องกดยืนยันว่าทำแล้ว</div>'}`;
      $('openMissionCouponWalletBtn')?.addEventListener('click',()=>{closeModal('missionModal');openCouponWallet();});
    }catch(err){const msg=err?.message||String(err||'ไม่ทราบสาเหตุ');box.innerHTML=`<h2>🎯 Mission กระทุ่มแบน</h2><div class="mission-note">โหลด Mission ไม่สำเร็จ<br><small>${esc(msg)}</small></div>`;console.error('Mission load failed',err);}
  }

  async function openShopDetails(shopId){
    trackAnalytics('shop_view',shopId);
    let shop=null;
    try{shop=await getFullShop(shopId);}catch(err){console.error(err);}
    if(!shop)return alert('ไม่พบข้อมูลร้านค้านี้');
    recordMissionShopView(shopId);
    const promo=visiblePromotionForShop(shopId);
    const rating=ratingForShop(shopId);
    const mapsTarget=googleMapsTarget(shop);
    const contactButtons=[
      mapsTarget?`<a class="detail-action go" href="${esc(mapsTarget.url)}" target="_blank" rel="noopener noreferrer">${esc(mapsTarget.label)}</a>`:'',
      shop.phone?`<a class="detail-action" href="tel:${esc(shop.phone)}">📞 โทรสั่ง / สอบถาม</a>`:'',
      shop.facebook?`<a class="detail-action" href="${esc(link(shop.facebook,'facebook'))}" target="_blank" rel="noopener noreferrer">Facebook</a>`:'',
      shop.line?`<a class="detail-action" href="${esc(link(shop.line,'line'))}" target="_blank" rel="noopener noreferrer">LINE</a>`:'',
      shop.tiktok?`<a class="detail-action" href="${esc(link(shop.tiktok,'tiktok'))}" target="_blank" rel="noopener noreferrer">TikTok</a>`:'',
      shop.instagram?`<a class="detail-action" href="${esc(link(shop.instagram,'instagram'))}" target="_blank" rel="noopener noreferrer">Instagram</a>`:'',
      shop.website?`<a class="detail-action" href="${esc(safeExternalUrl(shop.website))}" target="_blank" rel="noopener noreferrer">🌐 Website</a>`:'',
      shop.email?`<a class="detail-action" href="mailto:${esc(shop.email)}">✉️ Email</a>`:''
    ].filter(Boolean).join('');
    const services=serviceBadges(shop);
    const deliveryButtons=[
      shop.lineman_url?`<a class="detail-order lineman" href="${esc(safeExternalUrl(shop.lineman_url))}" target="_blank" rel="noopener noreferrer">สั่งผ่าน LINE MAN</a>`:'',
      shop.grab_url?`<a class="detail-order grab" href="${esc(safeExternalUrl(shop.grab_url))}" target="_blank" rel="noopener noreferrer">สั่งผ่าน GrabFood</a>`:'',
      shop.shopeefood_url?`<a class="detail-order shopee" href="${esc(safeExternalUrl(shop.shopeefood_url))}" target="_blank" rel="noopener noreferrer">สั่งผ่าน ShopeeFood</a>`:''
    ].filter(Boolean).join('');
    // Shared public shop links can be opened without a member account.
    // Offer app installation only to shared-link visitors who are not already
    // inside the native app or a standalone PWA. Do not hide normal shop actions.
    const sharedShopVisit=new URLSearchParams(location.search).get('shop')===String(shop.id);
    const installedWebApp=window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone===true;
    const nativeMarketApp=Boolean(window.marketIsNativeApp?.()||window.Capacitor?.isNativePlatform?.());
    const showSharedAppLink=sharedShopVisit&&!installedWebApp&&!nativeMarketApp;
    $('detailTitle').textContent=shop.name;
    // Render the actions once; move the same toolbar below the shop photo after summary is populated.
    $('shopDetailToolbar').innerHTML=`
      <div id="detailFavoriteHolder" class="detail-favorite-holder">${favoriteButton(shop.id,'detail-favorite')}</div>
      ${showSharedAppLink?'<button type="button" class="ktb-shared-shop-install" data-install-shared-shop aria-label="ดาวน์โหลดหรือติดตั้งแอปกระทุ่มแบนไปด้วยกัน">📲 โหลดแอป</button>':''}
    `;
    // Return toolbar to its stable host before replacing detail content on another shop.
    const existingShopToolbar=$('shopDetailToolbar');
    const stableShopHeader=document.querySelector('#shopDetailModal .ktb-shop-header');
    if(existingShopToolbar&&stableShopHeader&&existingShopToolbar.parentElement!==stableShopHeader){
      stableShopHeader.appendChild(existingShopToolbar);
    }
    $('detailSummary').innerHTML=`
      ${shop.cover_url?`<img class="detail-cover" src="${esc(shop.cover_url)}" alt="${esc(shop.name)}">`:''}
      <div class="detail-rating"><b>${rating.average?rating.average.toFixed(1):'ยังไม่มีคะแนน'}</b>
      <span>${rating.count?`${stars(rating.average)} (${rating.count} รีวิว)`:'เป็นคนแรกที่รีวิวร้านนี้'}</span></div>
      <p>${esc(shop.description||'ร้านค้าในตลาดกระทุ่มแบน')}</p>
      ${shop.address?`<p class="detail-address">📍 ${esc(shop.address)}</p>`:''}
      ${shop.landmark?`<p class="detail-landmark"><b>📍 จุดสังเกต:</b> ${esc(shop.landmark)}</p>`:''}
      ${services?`<section class="shop-service-panel" aria-label="บริการและสิ่งอำนวยความสะดวก"><h3>บริการและสิ่งอำนวยความสะดวก</h3><div class="service-badges detail-service-badges">${services}</div></section>`:''}
      ${promo?`<div class="detail-promo"><b>🔥 ${esc(promo.title)}</b><span>${esc(promo.description||'')}</span><small>⏰ ${esc(promotionTimingText(promo))}</small></div>`:''}
      <div id="shopPublicCouponBox" data-shop-coupons="${esc(shop.id)}"></div>
      ${deliveryButtons?`<div class="detail-order-grid">${deliveryButtons}</div>`:''}
      <div class="detail-action-grid">${contactButtons}</div>
      <div class="shop-share-actions">
        <button type="button" data-share-shop="${esc(shop.id)}">↗️ แชร์ร้านนี้</button>
        <button type="button" data-copy-shop-link="${esc(shop.id)}">🔗 คัดลอกลิงก์ร้าน</button>
        <button type="button" data-browse-other-shops>🏪 ดูร้านอื่นในตลาด</button>
      </div>
    `;
    // Move the actual toolbar directly BELOW the cover image; CSS alone cannot
    // change its DOM order. Keep the same element/ID and delegated button events.
    const shopToolbar=$('shopDetailToolbar');
    const shopSummary=$('detailSummary');
    const shopCover=shopSummary?.querySelector('.detail-cover');
    if(shopToolbar&&shopSummary){
      if(shopCover)shopCover.insertAdjacentElement('afterend',shopToolbar);
      else shopSummary.prepend(shopToolbar);
    }
    $('reviewShopId').value=shopId;
    $('reviewShopName').textContent=shop.name;
    closeModal('promotionDetailModal');
    openModal('shopDetailModal');
    // Reveal the requested shop as soon as its details modal is ready.
    document.documentElement.classList.remove('shop-link-pending');
    await Promise.all([loadShopReviews(shopId),loadPublicShopCoupons(shopId)]);
  }

  function shopDirectUrl(shopId){
    // Never share the current dashboard/checkout/auth URL or a Capacitor localhost
    // origin. Always use the approved production public URL from this repo's CNAME.
    // No seller_dashboard=1, admin_center, login, notification, or other query flags.
    const u=new URL('https://xn--12ca0dlkcdj5coe8c9fxa0hzg3bzd0a.com/');
    u.searchParams.set('shop',String(shopId));
    return u.toString();
  }
  function shopPreviewUrl(shopId){
    // Share-only preview endpoint on an independent Cloudflare Worker.
    // The original shopDirectUrl remains the canonical app deep link.
    const u=new URL('https://ktb-shop-share.together-green-ktb.workers.dev/');
    u.searchParams.set('shop',String(shopId));
    return u.toString();
  }
  async function copyShopDirectLink(shopId){
    const url=shopPreviewUrl(shopId);
    try{await navigator.clipboard.writeText(url);showNotice('คัดลอกลิงก์ร้านแล้ว');}
    catch(_e){prompt('คัดลอกลิงก์ร้านนี้',url);}
  }
  async function shareShopDirectLink(shopId){
    const shop=[...shops,...shopIndex].find(s=>String(s.id)===String(shopId));
    const title=shop?.name||'ร้านค้าในตลาดกระทุ่มแบน';
    const text=`ดูร้าน ${shop?.name||''} ในตลาดกระทุ่มแบน`;
    const url=shopPreviewUrl(shopId);

    // R8.8.9: Android production shell exposes this existing native bridge.
    // Calling it directly opens Android ACTION_SEND / Share Sheet and does not
    // depend on the production web page importing the Capacitor Share package.
    try{
      const nativeBridge=window.MarketNativeAlert;
      const cap=window.Capacitor;
      const platform=typeof cap?.getPlatform==='function'?cap.getPlatform():'';
      if(platform==='android'&&nativeBridge&&typeof nativeBridge.shareShop==='function'){
        nativeBridge.shareShop(title,text,url);
        return;
      }
    }catch(e){
      console.warn('Android native shop share bridge unavailable',e);
    }

    // iPhone / supported browsers keep the existing system Web Share sheet.
    if(typeof navigator.share==='function'){
      try{
        await navigator.share({title,text,url});
        return;
      }catch(e){
        if(e?.name==='AbortError')return;
        console.warn('Web Share unavailable; falling back to clipboard',e);
      }
    }

    await copyShopDirectLink(shopId);
  }
  function browseOtherShops(){
    closeModal('shopDetailModal');
    const u=new URL(window.location.href);
    ['shop','seller_dashboard','admin_center'].forEach(k=>u.searchParams.delete(k));
    history.replaceState({},'',u.pathname+(u.searchParams.toString()?`?${u.searchParams}`:'')+u.hash);
    document.getElementById('shops')?.scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function handleShopDirectLink(){
    const shopId=new URLSearchParams(location.search).get('shop');
    if(!shopId)return;
    // Direct shop links land on that shop, but the rest of the marketplace remains available.
    await openShopDetails(shopId);
  }

  async function loadShopReviews(shopId,targetId='reviewList'){
    const box=$(targetId);
    box.innerHTML='<p>กำลังโหลดรีวิว...</p>';
    if(!db){box.innerHTML='<p>ยังไม่มีรีวิว</p>';return;}

    const id=String(shopId||'').trim();
    let data=null,error=null;
    const rpcResult=await db.rpc('market_public_shop_reviews',{p_shop_id:id});
    if(!rpcResult.error){
      data=Array.isArray(rpcResult.data)?rpcResult.data:(rpcResult.data||[]);
    }else{
      console.warn('market_public_shop_reviews fallback',rpcResult.error);
      const fallbackDirect=await db
        .from('market_reviews')
        .select('id,shop_id,reviewer_name,rating,comment,status,created_at')
        .eq('shop_id',id)
        .eq('status','approved')
        .order('created_at',{ascending:false})
        .limit(50);
      data=fallbackDirect.data; error=fallbackDirect.error;
    }

    // Fallback สำหรับกรณี client/query ไม่คืนแถว ทั้งที่สถิติบอกว่าร้านมีรีวิว
    if(!error && (!data || !data.length) && (reviewStats[id]?.count||0)>0){
      const fallback=await db
        .from('market_reviews')
        .select('id,shop_id,reviewer_name,rating,comment,status,created_at')
        .eq('status','approved')
        .order('created_at',{ascending:false})
        .limit(500);
      if(!fallback.error){
        data=(fallback.data||[]).filter(r=>String(r.shop_id)===id).slice(0,50);
      }else{
        error=fallback.error;
      }
    }

    if(error){
      console.error('loadShopReviews failed', {shopId:id,error});
      box.innerHTML=`<p>โหลดรีวิวไม่สำเร็จ: ${esc(error.message)}</p>`;
      return;
    }
    box.innerHTML=(data||[]).length?(data||[]).map(r=>`
      <article class="review-item">
        <div><b>${esc(r.reviewer_name||'สมาชิกตลาด')}</b><span>${stars(r.rating)} ${Number(r.rating).toFixed(1)}</span></div>
        <p>${esc(r.comment||'')}</p>
        <small>${formatThaiDate(r.created_at)}</small>
        ${r.is_mine?'<small class="muted" style="display:block;margin-top:8px">รีวิวของบัญชีคุณเอง</small>':`<details class="review-actions-menu" style="position:relative;margin-top:6px;width:max-content;margin-left:auto"><summary aria-label="ตัวเลือกรีวิว" title="ตัวเลือกรีวิว" style="list-style:none;cursor:pointer;padding:2px 9px;border-radius:999px;font-size:22px;line-height:1;color:#6f625d;user-select:none">⋯</summary><div style="position:absolute;right:0;top:100%;z-index:30;min-width:190px;padding:8px;background:#fff;border:1px solid rgba(120,70,55,.18);border-radius:12px;box-shadow:0 8px 24px rgba(38,24,20,.14);display:grid;gap:6px"><button type="button" class="secondary" data-review-report="${esc(r.id)}" style="min-height:38px;text-align:left">🚩 รายงานรีวิว</button><button type="button" class="secondary" data-review-block="${esc(r.id)}" data-review-shop="${esc(id)}" data-review-target="${esc(targetId)}" style="min-height:38px;text-align:left">🚫 บล็อกผู้เขียน</button></div></details>`}
      </article>`).join(''):'<p class="empty-inline">ยังไม่มีรีวิว เป็นคนแรกที่แสดงความคิดเห็นได้เลย</p>';
  }


  async function reportReview(reviewId){
    if(!db)return;
    if(!session){
      openModal('authModal');
      return alert('กรุณาเข้าสู่ระบบก่อนรายงานรีวิว');
    }
    const reason=prompt('ระบุเหตุผลที่รายงานรีวิว เช่น สแปม / ข้อความไม่เหมาะสม / คุกคาม / ข้อมูลไม่จริง / อื่น ๆ');
    if(!reason||!String(reason).trim())return;
    try{
      const {error}=await db.rpc('market_report_review',{
        p_review_id:String(reviewId||''),
        p_reason:String(reason).trim().slice(0,120),
        p_details:null
      });
      if(error)throw error;
      alert('ส่งรายงานเรียบร้อยแล้ว ทีมงานจะตรวจสอบโดยเร็ว');
    }catch(err){
      alert('ส่งรายงานไม่สำเร็จ: '+friendlyAuthError(err.message));
    }
  }

  async function blockReviewAuthor(reviewId,shopId,targetId='reviewList'){
    if(!db)return;
    if(!session){
      openModal('authModal');
      return alert('กรุณาเข้าสู่ระบบก่อนบล็อกผู้ใช้');
    }
    if(!confirm('บล็อกผู้เขียนรีวิวนี้หรือไม่? หลังบล็อก รีวิวของผู้ใช้นี้จะไม่แสดงให้คุณเห็น'))return;
    try{
      const {error}=await db.rpc('market_block_review_author',{p_review_id:String(reviewId||'')});
      if(error)throw error;
      await loadShopReviews(shopId,targetId);
      alert('บล็อกผู้ใช้นี้แล้ว');
    }catch(err){
      alert('บล็อกผู้ใช้ไม่สำเร็จ: '+friendlyAuthError(err.message));
    }
  }

  async function loadAdminReviewReports(){
    const box=$('adminReviewReportList');
    if(!box||!db||profile?.role!=='admin')return;
    box.innerHTML='<p class="muted">กำลังโหลดรายงานรีวิว...</p>';
    const {data,error}=await db.rpc('market_admin_review_reports');
    if(error){
      box.innerHTML=`<p class="muted">โหลดรายงานไม่สำเร็จ: ${esc(error.message)}</p>`;
      return;
    }
    const rows=Array.isArray(data)?data:(data||[]);
    box.innerHTML=rows.length?rows.map(r=>{
      const status={pending:'รอตรวจสอบ',reviewed:'ตรวจแล้ว',actioned:'ดำเนินการแล้ว',dismissed:'ยกคำร้อง'}[r.status]||r.status||'-';
      const hidden=r.is_hidden?' • ซ่อนแล้ว':'';
      return `<article style="border:1px solid #e5e7eb;border-radius:14px;padding:14px;margin:10px 0;background:#fff">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b>🚩 ${esc(r.shop_name||'ร้านค้า')}</b><span class="muted">${esc(status)}${hidden}</span></div>
        <div style="margin-top:8px"><b>${stars(r.rating||0)}</b> ${esc(r.comment||'(ไม่พบข้อความรีวิว)')}</div>
        <small class="muted" style="display:block;margin-top:6px">ผู้เขียน: ${esc(r.reported_name||'สมาชิกตลาด')} • ผู้รายงาน: ${esc(r.reporter_name||'สมาชิกตลาด')} • เหตุผล: ${esc(r.reason||'-')}</small>
        ${r.details?`<small class="muted" style="display:block">รายละเอียด: ${esc(r.details)}</small>`:''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          ${r.is_hidden?`<button type="button" class="secondary" data-review-report-action="restore" data-report-id="${esc(r.id)}">↩️ คืนรีวิว</button>`:`<button type="button" class="danger" data-review-report-action="hide" data-report-id="${esc(r.id)}">🚫 ซ่อนรีวิว</button>`}
          <button type="button" class="secondary" data-review-report-action="dismiss" data-report-id="${esc(r.id)}">✓ ไม่พบปัญหา / ปิดรายงาน</button>
        </div>
      </article>`;
    }).join(''):'<p class="muted">ยังไม่มีรายงานรีวิว</p>';
  }

  async function handleAdminReviewReport(reportId,action){
    if(!db||profile?.role!=='admin')return;
    const labels={hide:'ซ่อนรีวิวนี้',restore:'คืนรีวิวนี้',dismiss:'ปิดรายงานนี้โดยไม่ซ่อนรีวิว'};
    if(!confirm(`${labels[action]||'ดำเนินการ'} หรือไม่?`))return;
    try{
      const {error}=await db.rpc('market_admin_handle_review_report',{
        p_report_id:reportId,
        p_action:action,
        p_admin_note:null
      });
      if(error)throw error;
      await loadAdminReviewReports();
      await loadReviewStats().catch(()=>{});
      renderShops();
    }catch(err){
      alert('ดำเนินการไม่สำเร็จ: '+friendlyAuthError(err.message));
    }
  }

  function toLocalDateTimeInput(value){
    if(!value)return '';
    const d=new Date(value);
    if(Number.isNaN(d.getTime()))return '';
    const pad=n=>String(n).padStart(2,'0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function openPromotionForm(shopId,promotion=null){
    if(!session)return openModal('authModal');
    const form=$('promotionForm');
    form.reset();
    form.elements.id.value=promotion?.id||'';
    form.elements.shop_id.value=shopId;
    form.elements.title.value=promotion?.title||'';
    form.elements.discount_text.value=promotion?.discount_text||'';
    form.elements.description.value=promotion?.description||'';
    form.elements.image_url.value=promotion?.image_url||'';
    form.elements.existing_image_url.value=promotion?.image_url||'';
    form.elements.promotion_image.value='';
    const preview=$('promotionImagePreview');
    if(preview){preview.innerHTML=promotion?.image_url?`<img src="${esc(promotion.image_url)}" alt="รูปโปรโมชั่นปัจจุบัน"><small>รูปปัจจุบัน — เลือกรูปใหม่เพื่อแทนที่</small>`:'<small>ระบบจะย่อรูปอัตโนมัติให้ไม่เกินประมาณ 450 KB</small>';}
    form.elements.starts_at.value=toLocalDateTimeInput(promotion?.starts_at);
    form.elements.ends_at.value=toLocalDateTimeInput(promotion?.ends_at);
    form.elements.active.checked=promotion ? promotion.active!==false : true;
    form.elements.featured.checked=Boolean(promotion?.featured);
    const shop=shops.find(s=>s.id===shopId);
    $('promotionShopName').textContent=shop?.name||'ร้านของฉัน';
    $('promotionFormTitle').textContent=promotion?'แก้ไขโปรโมชั่น':'เพิ่มโปรโมชั่น';
    form.querySelector('button[type=submit]').textContent=promotion?'บันทึกการแก้ไข':'เผยแพร่โปรโมชั่น';
    openModal('promotionModal');
  }

  async function editPromotion(promotionId,shopId){
    const {data,error}=await db.from('market_promotions').select('*').eq('id',promotionId).eq('owner_id',session.user.id).single();
    if(error)return alert('โหลดโปรโมชั่นไม่สำเร็จ: '+friendlyAuthError(error.message));
    closeModal('managePromotionsModal');
    openPromotionForm(shopId,data);
  }

  async function togglePromotion(promotionId,shopId,currentActive){
    const next=!currentActive;
    if(next){
      const {data:target,error:targetError}=await db.from('market_promotions').select('*').eq('id',promotionId).eq('owner_id',session.user.id).single();
      if(targetError)return alert(friendlyAuthError(targetError.message));
      const {data:existing,error:loadError}=await db.from('market_promotions').select('id,starts_at,ends_at,active').eq('shop_id',shopId).eq('owner_id',session.user.id).eq('active',true).neq('id',promotionId);
      if(loadError)return alert(friendlyAuthError(loadError.message));
      if(exceedsThreeConcurrent(existing||[],{...target,active:true}))return alert('ช่วงเวลานี้มีโปรโมชั่นใช้งานซ้อนกันครบ 3 โปรโมชั่นแล้ว กรุณาปิดหรือปรับช่วงเวลาโปรอื่นก่อน');
    }
    const {error}=await db.from('market_promotions').update({active:next}).eq('id',promotionId).eq('owner_id',session.user.id);
    if(error)return alert('เปลี่ยนสถานะไม่สำเร็จ: '+friendlyAuthError(error.message));
    await Promise.all([loadOwnerPromotions(shopId),loadPromotions()]);
    renderShops();renderRecommended();
  }

  async function duplicatePromotion(promotionId,shopId){
    const {data,error}=await db.from('market_promotions').select('*').eq('id',promotionId).eq('owner_id',session.user.id).single();
    if(error)return alert('คัดลอกโปรโมชั่นไม่สำเร็จ: '+friendlyAuthError(error.message));
    const copy={...data,title:`${data.title} (สำเนา)`,active:false,featured:false};
    delete copy.id; delete copy.created_at; delete copy.updated_at; delete copy.shop;
    const {error:insertError}=await db.from('market_promotions').insert(copy);
    if(insertError)return alert('คัดลอกโปรโมชั่นไม่สำเร็จ: '+friendlyAuthError(insertError.message));
    showNotice('คัดลอกโปรโมชั่นแล้ว โดยตั้งเป็นปิดใช้งานไว้ก่อน');
    await loadOwnerPromotions(shopId);
  }


  async function openPromotionManager(shopId){
    if(!session)return openModal('authModal');
    const shop=shops.find(s=>s.id===shopId);
    $('managePromotionShopName').textContent=shop?.name||'ร้านของฉัน';
    $('managePromotionShopId').value=shopId;
    openModal('managePromotionsModal');
    ensureShopCouponManagerUI();
    await Promise.all([loadOwnerPromotions(shopId),loadShopCoupons(shopId)]);
  }

  async function loadOwnerPromotions(shopId){
    const box=$('ownerPromotionList');
    box.innerHTML='<p>กำลังโหลดโปรโมชั่น...</p>';
    const {data,error}=await db
      .from('market_promotions')
      .select('*')
      .eq('shop_id',shopId)
      .eq('owner_id',session.user.id)
      .order('created_at',{ascending:false});
    if(error){box.innerHTML=`<p class="form-message">${esc(error.message)}</p>`;return;}
    const rows=data||[];
    box.innerHTML=rows.length?rows.map(p=>`<article class="owner-promo-item" data-promotion-id="${esc(p.id)}">
      <div>
        <div class="owner-promo-title"><b>${esc(p.title)}</b><span class="owner-promo-state ${promotionState(p)}">${esc(ownerPromotionStateText(p))}</span></div>
        <p>${esc(p.description||'ไม่มีรายละเอียด')}</p>
        <small>⏰ ${esc(promotionTimingText(p))}</small>
      </div>
      <div class="owner-promo-actions">
        <button type="button" class="ghost" data-action="edit-promotion" data-promotion-id="${esc(p.id)}" data-shop-id="${esc(shopId)}">แก้ไข</button>
        <button type="button" class="ghost" data-action="toggle-promotion" data-promotion-id="${esc(p.id)}" data-shop-id="${esc(shopId)}" data-active="${p.active!==false}">${p.active!==false?'ปิดใช้งาน':'เปิดใช้งาน'}</button>
        <button type="button" class="ghost" data-action="duplicate-promotion" data-promotion-id="${esc(p.id)}" data-shop-id="${esc(shopId)}">คัดลอก</button>
        <button type="button" class="danger delete-promotion-btn" data-action="delete-promotion" data-promotion-id="${esc(p.id)}" data-shop-id="${esc(shopId)}">ลบ</button>
      </div>
    </article>`).join(''):'<div class="empty-inline">ร้านนี้ยังไม่มีโปรโมชั่น</div>';
  }

  async function deletePromotion(promotionId,shopId){
    if(!confirm('ต้องการลบโปรโมชั่นนี้ใช่หรือไม่? เมื่อลบแล้วจะกู้คืนไม่ได้'))return;
    const {data:promotion}=await db.from('market_promotions').select('image_url').eq('id',promotionId).eq('owner_id',session.user.id).maybeSingle();
    const {error}=await db
      .from('market_promotions')
      .delete()
      .eq('id',promotionId)
      .eq('owner_id',session.user.id);
    if(error)return alert('ลบโปรโมชั่นไม่สำเร็จ: '+friendlyAuthError(error.message));
    if(promotion?.image_url)await removeStoredImage(promotion.image_url,'promotion-images');
    showNotice('ลบโปรโมชั่นและรูปภาพเรียบร้อยแล้ว');
    await Promise.all([loadOwnerPromotions(shopId),loadPromotions()]);
    renderShops();renderRecommended();
  }

  async function submitPromotion(ev){
    ev.preventDefault();
    if(!db||!session)return;
    const form=ev.currentTarget,fd=new FormData(form);
    const promotionId=String(fd.get('id')||'');
    const shopId=String(fd.get('shop_id')||'');
    const imageFile=fd.get('promotion_image');
    const previousImageUrl=String(fd.get('existing_image_url')||'');
    const payload={
      shop_id:shopId,
      owner_id:session.user.id,
      title:String(fd.get('title')||'').trim(),
      description:fd.get('description')||null,
      discount_text:fd.get('discount_text')||null,
      image_url:fd.get('image_url')||previousImageUrl||null,
      starts_at:fd.get('starts_at')?new Date(fd.get('starts_at')).toISOString():new Date().toISOString(),
      ends_at:fd.get('ends_at')?new Date(fd.get('ends_at')).toISOString():null,
      active:form.elements.active.checked,
      featured:form.elements.featured.checked
    };
    const btn=form.querySelector('button[type=submit]');
    btn.disabled=true;btn.textContent='กำลังบันทึก...';
    try{
      const {data:existing,error:loadError}=await db
        .from('market_promotions')
        .select('id,starts_at,ends_at,active')
        .eq('shop_id',shopId)
        .eq('owner_id',session.user.id)
        .eq('active',true)
        .neq('id',promotionId||'00000000-0000-0000-0000-000000000000');
      if(loadError)throw loadError;
      if(payload.active&&exceedsThreeConcurrent(existing||[],payload)){
        throw new Error('ร้านหนึ่งสามารถมีโปรโมชั่นที่มีช่วงเวลาใช้งานซ้อนกันได้สูงสุด 3 โปรโมชั่น กรุณาปรับวันเริ่มหรือวันสิ้นสุดของโปรนี้');
      }
      let uploadedImageUrl='';
      if(imageFile&&imageFile.size){
        uploadedImageUrl=await uploadCompressedImage(imageFile,'promotion-images',`${session.user.id}/${shopId}`,{maxWidth:1200,maxHeight:900,maxBytes:450*1024});
        payload.image_url=uploadedImageUrl;
      }
      const result=promotionId
        ? await db.from('market_promotions').update(payload).eq('id',promotionId).eq('owner_id',session.user.id)
        : await db.from('market_promotions').insert(payload);
      if(result.error){if(uploadedImageUrl)await removeStoredImage(uploadedImageUrl,'promotion-images');throw result.error;}
      if(uploadedImageUrl&&previousImageUrl&&uploadedImageUrl!==previousImageUrl)await removeStoredImage(previousImageUrl,'promotion-images');
      closeModal('promotionModal');form.reset();
      showNotice(promotionId?'แก้ไขโปรโมชั่นเรียบร้อยแล้ว':'เพิ่มโปรโมชั่นแล้ว และแสดงบนหน้าเว็บไซต์ทันที');
      await loadPromotions();
      if($('managePromotionShopId').value===shopId)await loadOwnerPromotions(shopId);
    }catch(err){alert('เพิ่มโปรโมชั่นไม่สำเร็จ: '+friendlyAuthError(err.message));}
    finally{btn.disabled=false;btn.textContent='เผยแพร่โปรโมชั่น';}
  }

  async function submitReview(ev){
    ev.preventDefault();
    if(!db)return;
    if(!session){
      closeModal('reviewModal');
      openModal('authModal');
      return alert('กรุณาเข้าสู่ระบบก่อนเขียนรีวิว');
    }
    const form=ev.currentTarget,fd=new FormData(form);
    const shopId=String(fd.get('shop_id')||'');
    if(!currentDisplayName()){
      alert('ก่อนรีวิว กรุณาตั้ง “ชื่อที่ใช้แสดงในระบบ” ก่อน');
      closeModal('reviewModal');
      openProfileNameEditor();
      return;
    }
    const payload={
      shop_id:shopId,
      user_id:session.user.id,
      reviewer_name:currentDisplayName()||'สมาชิกตลาด',
      rating:Number(fd.get('rating')),
      comment:String(fd.get('comment')||'').trim(),
      status:'approved',
      mission_touched_at:new Date().toISOString()
    };
    const btn=form.querySelector('button[type=submit]');
    btn.disabled=true;btn.textContent='กำลังส่งรีวิว...';
    try{
      const {error}=await db.from('market_reviews').upsert(payload,{onConflict:'shop_id,user_id'});
      if(error)throw error;
      closeModal('reviewModal');form.reset();
      showNotice('บันทึกรีวิวของคุณแล้ว ขอบคุณที่ช่วยแนะนำร้านในชุมชน');
      await loadReviewStats();
      await loadShopReviews(shopId);
      renderShops();renderRecommended();missionProgressCache=null;refreshMissionNav().catch(()=>{});
    }catch(err){alert('ส่งรีวิวไม่สำเร็จ: '+friendlyAuthError(err.message));}
    finally{btn.disabled=false;btn.textContent='ส่งรีวิว';}
  }


  const MARKET_MAP_CENTER={lat:13.6549,lng:100.2639};
  const MARKET_MAP_MAX_DISTANCE_KM=30;

  function validCoordinates(shop){
    const lat=Number(shop?.latitude), lng=Number(shop?.longitude);
    return Number.isFinite(lat) && Number.isFinite(lng) && lat>=-90 && lat<=90 && lng>=-180 && lng<=180 && !(lat===0&&lng===0);
  }

  function validMarketCoordinates(shop){
    if(!validCoordinates(shop))return false;
    return distanceKm(MARKET_MAP_CENTER.lat,MARKET_MAP_CENTER.lng,Number(shop.latitude),Number(shop.longitude))<=MARKET_MAP_MAX_DISTANCE_KM;
  }

  function distanceKm(lat1, lon1, lat2, lon2){
    const toRad=value=>Number(value)*Math.PI/180;
    const earth=6371;
    const dLat=toRad(lat2-lat1), dLon=toRad(lon2-lon1);
    const a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
    return earth*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
  }

  function shopDistance(shop){
    if(!userLocation||!validCoordinates(shop))return null;
    return distanceKm(userLocation.lat,userLocation.lng,Number(shop.latitude),Number(shop.longitude));
  }

  function formatDistance(km){
    if(km==null||!Number.isFinite(km))return '';
    if(km<1)return `${Math.max(1,Math.round(km*1000))} เมตร`;
    return `${km.toFixed(km<10?1:0)} กม.`;
  }

  function showUserLocation(position,{centerMap=true}={}){
    const lat=position.coords.latitude, lng=position.coords.longitude, accuracy=position.coords.accuracy||0;
    userLocation={lat,lng,accuracy};
    if(userMarker)map.removeLayer(userMarker);
    if(userAccuracyCircle)map.removeLayer(userAccuracyCircle);
    userMarker=L.circleMarker([lat,lng],{radius:10,color:'#fff',weight:3,fillColor:'#2677ff',fillOpacity:1}).addTo(map).bindPopup('ตำแหน่งปัจจุบันของคุณ');
    userAccuracyCircle=L.circle([lat,lng],{radius:accuracy,color:'#2677ff',weight:1,fillColor:'#2677ff',fillOpacity:.08}).addTo(map);
    if(centerMap){map.setView([lat,lng],17);userMarker.openPopup();$('map').scrollIntoView({behavior:'smooth',block:'center'});}
    const option=$('shopSort')?.querySelector('option[value="distance"]');
    if(option)option.disabled=false;
    renderShops();
  }


  // v0.5.22.146: shared, on-demand location permission/help UI.
  // Geolocation is requested only after the user invokes a feature that needs it.
  window.KBLocationHelp = window.KBLocationHelp || {
    close(){
      document.getElementById('kbLocationHelpModal')?.remove();
    },
    show({error,retry,context='ฟังก์ชันนี้'}={}){
      this.close();
      const code=Number(error?.code||0);
      const denied=code===1;
      const unavailable=code===2;
      const isiOS=/iPad|iPhone|iPod/.test(navigator.userAgent);
      const isAndroid=/Android/i.test(navigator.userAgent);
      let title='📍 กรุณาเปิดการเข้าถึงตำแหน่ง';
      let detail=denied
        ? `คุณยังไม่ได้อนุญาตให้ใช้ตำแหน่งสำหรับ ${context}`
        : unavailable
          ? 'ไม่พบตำแหน่งปัจจุบัน กรุณาเปิด GPS / Location Services ของเครื่อง'
          : 'ยังไม่สามารถอ่านตำแหน่งได้ กรุณาตรวจสอบการตั้งค่าตำแหน่งแล้วลองอีกครั้ง';
      let steps=isiOS
        ? 'iPhone/iPad: เปิด Settings → Privacy & Security → Location Services และตรวจสอบสิทธิ์ของ Safari/แอปที่กำลังใช้งาน'
        : isAndroid
          ? 'Android: เปิด Location ของเครื่อง และตรวจสอบสิทธิ์ Location ของ Chrome/แอปที่กำลังใช้งาน'
          : 'เบราว์เซอร์: เปิดสิทธิ์ Location ของเว็บไซต์นี้จากไอคอนด้านซ้ายของแถบที่อยู่ แล้วลองอีกครั้ง';
      const wrap=document.createElement('div');
      wrap.id='kbLocationHelpModal';
      wrap.setAttribute('role','dialog');
      wrap.setAttribute('aria-modal','true');
      wrap.innerHTML=`<div class="kb-location-help-card">
        <button type="button" class="kb-location-help-x" aria-label="ปิด">×</button>
        <h3>${title}</h3>
        <p>${detail}</p>
        <div class="kb-location-help-steps">${steps}</div>
        <div class="kb-location-help-actions">
          <button type="button" class="kb-location-help-cancel">ไว้ภายหลัง</button>
          <button type="button" class="kb-location-help-retry">ลองอีกครั้ง</button>
        </div>
      </div>`;
      Object.assign(wrap.style,{position:'fixed',inset:'0',zIndex:'2147483646',background:'rgba(0,0,0,.55)',display:'flex',alignItems:'center',justifyContent:'center',padding:'18px'});
      const card=wrap.querySelector('.kb-location-help-card');
      Object.assign(card.style,{width:'min(440px,100%)',maxHeight:'85vh',overflow:'auto',background:'#fff',borderRadius:'18px',padding:'22px',boxShadow:'0 18px 60px rgba(0,0,0,.28)',position:'relative',color:'#222'});
      Object.assign(wrap.querySelector('h3').style,{margin:'0 32px 10px 0',fontSize:'20px'});
      Object.assign(wrap.querySelector('p').style,{margin:'0 0 12px',lineHeight:'1.55'});
      Object.assign(wrap.querySelector('.kb-location-help-steps').style,{background:'#f6f7f9',borderRadius:'12px',padding:'12px',fontSize:'14px',lineHeight:'1.55'});
      Object.assign(wrap.querySelector('.kb-location-help-actions').style,{display:'flex',gap:'10px',justifyContent:'flex-end',marginTop:'16px',flexWrap:'wrap'});
      for(const b of wrap.querySelectorAll('button')) Object.assign(b.style,{border:'0',borderRadius:'10px',padding:'10px 14px',fontWeight:'700',cursor:'pointer'});
      Object.assign(wrap.querySelector('.kb-location-help-retry').style,{background:'#d71920',color:'#fff'});
      Object.assign(wrap.querySelector('.kb-location-help-cancel').style,{background:'#eee',color:'#333'});
      Object.assign(wrap.querySelector('.kb-location-help-x').style,{position:'absolute',right:'12px',top:'10px',background:'transparent',fontSize:'26px',padding:'2px 8px'});
      const close=()=>this.close();
      wrap.querySelector('.kb-location-help-x').addEventListener('click',close);
      wrap.querySelector('.kb-location-help-cancel').addEventListener('click',close);
      wrap.addEventListener('click',e=>{if(e.target===wrap)close();});
      wrap.querySelector('.kb-location-help-retry').addEventListener('click',()=>{
        close();
        if(typeof retry==='function') setTimeout(retry,120);
      });
      document.body.appendChild(wrap);
    }
  };

  function requestUserLocation({sortNearby=false}={}){
    if(!navigator.geolocation)return alert('อุปกรณ์นี้ไม่รองรับการระบุตำแหน่ง');
    const btn=$('nearBtn');
    const old=btn?.textContent;
    if(btn){btn.disabled=true;btn.textContent='กำลังหาตำแหน่ง...';}
    navigator.geolocation.getCurrentPosition(
      position=>{
        showUserLocation(position);
        if(sortNearby){shopSort='distance';$('shopSort').value='distance';resetShopList();}
        if(btn){btn.disabled=false;btn.textContent=old||'📍 ร้านใกล้ฉัน';}
      },
      error=>{
        if(btn){btn.disabled=false;btn.textContent=old||'📍 ร้านใกล้ฉัน';}
        window.KBLocationHelp?.show({error,retry:()=>requestUserLocation({sortNearby}),context:'ร้านใกล้ฉัน'});
      },
      {enableHighAccuracy:true,timeout:12000,maximumAge:60000}
    );
  }

  function filteredShops(){
    return shops;
  }

  async function resetShopList({scroll=false}={}){
    await loadPublicShops({reset:true,scroll});
  }

  function shopCard(s, dashboard=false, context="public"){
    const category=s.category?.name||'ร้านค้า';
    const cover=s.cover_url?`<img src="${esc(s.cover_url)}" alt="${esc(s.name)}" loading="lazy" onerror="this.remove()">`:'';
    const rating=ratingForShop(s.id);
    const state=openState(s);

    if(dashboard){
      const status=`<span class="status-pill ${s.status==='approved'?'approved':''}">${s.status==='approved'?'เผยแพร่แล้ว':s.status==='archived'?'ปิดใช้งาน (กู้คืนได้)':s.status==='rejected'?(s.owner_cancelled?'ยกเลิกโดยผู้สมัคร':'ไม่อนุมัติ'):'รอตรวจสอบ'}</span>`;
      return `<article class="card" data-id="${esc(s.id)}">
        <div class="card-img">${cover}<span class="tag">${esc(category)}</span></div>
        <div class="card-body">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:start"><h3>${esc(s.name)}</h3>${status}</div>
          <div class="rating-line"><span>${stars(rating.average)}</span><b>${rating.count?rating.average.toFixed(1):'ใหม่'}</b><small>${rating.count?`(${rating.count})`:'ยังไม่มีรีวิว'}</small></div>
          <p>${esc(s.description||'ร้านค้าในตลาดกระทุ่มแบน')}</p>
          <div class="community-actions"><button data-action="details">ดูรายละเอียด</button><button data-action="seller-reviews">💬 รีวิวลูกค้า</button>${favoriteButton(s.id)}</div>
          ${context==='mine'?`<div class="admin-actions">${s.status==='pending'?'<button type="button" class="danger" data-action="owner-cancel-pending">ยกเลิกคำขอสมัครร้าน</button>':'<button type="button" class="secondary" data-action="owner-hide-shop">ซ่อนร้านจากรายการ</button>'}</div>`:''}
          <div class="admin-actions"><button data-action="edit">แก้ไขร้าน</button><button class="manage-promo-btn" data-action="manage-promotions">⚙️ จัดการโปรโมชั่น</button><button data-action="promotion">+ เพิ่มโปรโมชั่น</button>${context==='admin'&&profile?.role==='admin'&&['pending','rejected'].includes(s.status)?'<button data-action="approve">อนุมัติ</button>':''}${context==='admin'&&profile?.role==='admin'?`${s.status==='approved'&&s.delivery_access_known?`<button class="${s.delivery_access_enabled?'delivery-access-on':'delivery-access-off'}" data-action="admin-delivery-toggle" data-enabled="${s.delivery_access_enabled?'true':'false'}">${s.delivery_access_enabled?'🟢 Delivery เปิด':'⚪ Delivery ปิด'}</button>`:''}<button data-action="feature">${s.featured?'ยกเลิกแนะนำ':'แนะนำร้าน'}</button>${s.status==='approved'?'<button type="button" class="danger" data-action="archive-shop">🗃️ ปิดใช้งานร้าน</button>':''}${s.status==='archived'?'<button type="button" class="secondary" data-action="restore-shop">↩️ กู้คืนร้าน</button>':''}${s.status==='pending'?'<button data-action="reject">ไม่อนุมัติ</button>':''}`:''}</div>
        </div>
      </article>`;
    }

    return `<article class="card compact-shop-card" data-id="${esc(s.id)}">
      <div class="card-img">${cover}</div>
      <div class="card-body">
        <h3>${esc(s.name)}</h3>
        <div class="rating-line">
          <span>${stars(rating.average)}</span>
          <b>${rating.count?rating.average.toFixed(1):'ใหม่'}</b>
          <small>${rating.count?`${rating.count} รีวิว`:'ยังไม่มีรีวิว'}</small>
        </div>
        <p class="compact-shop-description">${esc(s.description||'ร้านค้าในตลาดกระทุ่มแบน')}</p>
        ${serviceBadges(s,3)?`<div class="service-badges shop-card-services" aria-label="บริการของร้าน">${serviceBadges(s,3)}</div>`:''}
        <div class="compact-shop-footer">
          <div class="open-badge ${state.open===false?'closed':''}">${state.open===true?'🟢':state.open===false?'🔴':'🕒'} ${esc(state.text)}</div>
          <button data-action="details">ดูรายละเอียด</button>
        </div>
      </div>
    </article>`;
  }

  function renderShops(){
    const shown=shops;
    const totalPages=Math.max(1,Math.ceil(shopTotalCount/SHOP_PAGE_SIZE));
    const currentPage=Math.min(shopPage+1,totalPages);
    const start=shopTotalCount?shopPage*SHOP_PAGE_SIZE+1:0;
    const end=shopTotalCount?Math.min(shopPage*SHOP_PAGE_SIZE+shown.length,shopTotalCount):0;

    $('shopGrid').innerHTML=shown.map(s=>shopCard(s)).join('');
    $('resultCount').textContent=shopTotalCount
      ? `พบ ${shopTotalCount} ร้าน • แสดง ${start}–${end} • หน้า ${currentPage} จาก ${totalPages}`
      : 'ไม่พบร้านค้า';
    $('shopCount').textContent=shopIndex.length;
    $('emptyState').classList.toggle('hidden',shopTotalCount>0);

    renderShopPagination(totalPages,currentPage);
    renderPins(shopIndex);
  }

  function paginationItems(totalPages,current){
    if(totalPages<=7)return Array.from({length:totalPages},(_,i)=>i+1);
    const items=[1];
    let from=Math.max(2,current-1),to=Math.min(totalPages-1,current+1);
    if(current<=3)to=4;
    if(current>=totalPages-2)from=totalPages-3;
    if(from>2)items.push('…');
    for(let i=from;i<=to;i++)items.push(i);
    if(to<totalPages-1)items.push('…');
    items.push(totalPages);
    return items;
  }

  function renderShopPagination(totalPages,currentPage){
    const pager=$('shopPagination');
    if(!pager)return;
    if(shopTotalCount<=SHOP_PAGE_SIZE){
      pager.innerHTML='';
      pager.classList.add('hidden');
      return;
    }
    pager.classList.remove('hidden');
    const pages=paginationItems(totalPages,currentPage).map(item=>item==='…'
      ? '<span class="page-ellipsis" aria-hidden="true">…</span>'
      : `<button type="button" class="page-number ${item===currentPage?'active':''}" data-shop-page="${item-1}" ${item===currentPage?'aria-current="page"':''}>${item}</button>`).join('');
    pager.innerHTML=`
      <div class="pagination-summary">หน้า <b>${currentPage}</b> จาก <b>${totalPages}</b></div>
      <div class="pagination-controls">
        <button type="button" class="page-nav first" data-shop-page="0" ${currentPage===1?'disabled':''}>⏮ หน้าแรก</button>
        <button type="button" class="page-nav" data-shop-page="${shopPage-1}" ${currentPage===1?'disabled':''}>← ก่อนหน้า</button>
        <div class="page-numbers" aria-label="เลือกหน้าร้านค้า">${pages}</div>
        <button type="button" class="page-nav" data-shop-page="${shopPage+1}" ${currentPage===totalPages?'disabled':''}>ถัดไป →</button>
      </div>`;
  }

  function renderPins(list){
    if(mapMarkerLayer)mapMarkerLayer.clearLayers();
    mapMarkers=[];
    const filtered=filteredMapShops(list);
    const valid=filtered.filter(validMarketCoordinates);
    const invalidCount=filtered.filter(s=>validCoordinates(s)&&!validMarketCoordinates(s)).length;
    valid.forEach(shop=>{
      const ll=[+shop.latitude,+shop.longitude];
      const marker=L.marker(ll,{icon:shopMarkerIcon(shop)}).bindPopup(markerPopup(shop),{maxWidth:290});
      mapMarkers.push(marker);
      mapMarkerLayer.addLayer(marker);
    });
    $('mapResultCount') && ($('mapResultCount').textContent=`แสดง ${valid.length} ร้านบนแผนที่${invalidCount?` • ไม่แสดง ${invalidCount} ร้านที่พิกัดอยู่นอกพื้นที่`:''}`);
    if(valid.length>1){
      const bounds=L.latLngBounds(valid.map(s=>[+s.latitude,+s.longitude]));
      map.fitBounds(bounds.pad(.22),{maxZoom:16});
    }else if(valid.length===1){
      map.setView([+valid[0].latitude,+valid[0].longitude],17);
    }
  }


  function cleanDisplayName(value=''){
    return String(value||'').replace(/\s+/g,' ').trim().slice(0,50);
  }

  function currentDisplayName(){
    return cleanDisplayName(profile?.display_name||session?.user?.user_metadata?.display_name||'');
  }

  async function saveMyDisplayName(name,{silent=false}={}){
    if(!db||!session?.user?.id)throw new Error('กรุณาเข้าสู่ระบบก่อน');
    const displayName=cleanDisplayName(name);
    if(displayName.length<2)throw new Error('กรุณาตั้งชื่ออย่างน้อย 2 ตัวอักษร');
    const {data,error}=await db.rpc('market_set_my_display_name',{p_display_name:displayName});
    if(error)throw error;
    const {data:p,error:profileError}=await db.from('market_profiles').select('*').eq('id',session.user.id).maybeSingle();
    if(profileError)throw profileError;
    profile=p;
    try{await db.auth.updateUser({data:{display_name:displayName,terms_version:'1.0',terms_accepted_at:new Date().toISOString()}});}catch(_err){}
    updateAccountUI();
    fillProfileDisplayName();
    await loadMyRiderApplication();
    if(!silent)alert('บันทึกชื่อที่ใช้แสดงเรียบร้อยแล้ว');
    return data;
  }

  function fillProfileDisplayName(){
    const form=$('profileDisplayNameForm');
    if(!form)return;
    const name=currentDisplayName();
    form.elements.display_name.value=name;
    const status=$('profileNameStatus');
    if(status)status.textContent=name?`แสดงเป็น “${name}”`:'ยังไม่ได้ตั้งชื่อ';
  }

  function openProfileNameEditor(){
    if(!session)return openModal('authModal');
    const form=$('mobileProfileDisplayNameForm');
    if(form?.elements?.display_name)form.elements.display_name.value=currentDisplayName();
    openModal('profileNameModal');
    setTimeout(()=>form?.elements?.display_name?.focus(),80);
  }

  function nativePushAppId(){
    try{
      const appId=String(window.MarketNativeAlert?.getAppId?.()||'').trim();
      if(appId==='com.krathumbaen.together'||appId==='com.krathumbaen.together.test') return appId;
    }catch(_err){}
    // Existing TEST Android builds do not expose getAppId(), so keep their current identity.
    return 'com.krathumbaen.together.test';
  }

  function isNativeMarketApp(){
    try{if(window.Capacitor?.isNativePlatform?.())return true;}catch(_err){}
    return Boolean(window.MarketNativeAlert);
  }

  // R8.1: keep Native FCM registration independent from Realtime/Web Push.
  // Resource-safe: token changes/login sync immediately; passive resume checks are throttled.
  // The native bridge owns Capacitor registration; this layer only keeps the
  // signed-in user's current token active in Supabase and rechecks on resume.
  let nativePushRegistrationInFlight=null;
  let nativePushLastSyncAt=0;
  let nativePushLastSyncedToken='';
  let nativePushLastSyncedUserId='';
  const NATIVE_PUSH_SYNC_TTL_MS=60*60*1000;

  // R16: local Native audio test helper. No order is created and no Push is sent.
  window.marketNativeAudioTest={
    appId:()=>nativePushAppId(),
    order:()=>{try{window.MarketNativeAlert?.testOrderAlert?.();return true}catch(_err){return false}},
    rider:()=>{try{window.MarketNativeAlert?.testRiderAlert?.();return true}catch(_err){return false}},
    stop:()=>{try{if(window.MarketNativeAlert?.stopAlert)window.MarketNativeAlert.stopAlert();else window.MarketNativeAlert?.stopRiderAlert?.();return true}catch(_err){return false}}
  };

  async function syncNativePushToken({token='',force=false}={}){
    if(!db || !session?.user?.id)return {ok:false,reason:'not_logged_in'};
    const current=String(token||window.marketNativeFcmToken||'').trim();
    if(!current)return {ok:false,reason:'no_token'};
    const now=Date.now();
    if(!force&&session.user.id===nativePushLastSyncedUserId&&current===nativePushLastSyncedToken&&(now-nativePushLastSyncAt)<NATIVE_PUSH_SYNC_TTL_MS){
      return {ok:true,reason:'recently_synced',token:current};
    }
    try{
      const payload={
        user_id:session.user.id,
        fcm_token:current,
        platform:'android',
        app_id:nativePushAppId(),
        device_name:String(navigator.userAgent||'Android').slice(0,250),
        is_active:true,
        updated_at:new Date().toISOString()
      };
      // When an Android device switches from one account to another, an existing
      // fcm_token row may belong to the previous account. Ordinary RLS blocks
      // cross-account UPSERT, so only the authenticated server-side RPC may
      // rebind that exact token (never transfer tokens through admin SQL).
      const intendedUserId=payload.user_id;
      const {data:authData,error:authError}=await db.auth.getSession();
      if(authError||authData?.session?.user?.id!==intendedUserId){
        return {ok:false,reason:'session_changed'};
      }
      const {error:upsertError}=await db.from('market_native_push_tokens')
        .upsert(payload,{onConflict:'fcm_token'});
      if(upsertError){
        console.warn('[NativePush] direct token sync failed; checking server-side rebind',{
          code:upsertError.code,message:upsertError.message
        });
        // This function is purpose-built for account switching. It obtains the
        // target user ID from auth.uid(), NOT from a client-supplied user_id.
        const {data:rebound,error:rebindError}=await db.rpc('market_claim_my_native_push_token',{
          p_fcm_token:current,
          p_platform:'android',
          p_app_id:payload.app_id,
          p_device_name:payload.device_name
        });
        if(rebindError)throw new Error(`Token sync: ${upsertError.message}; secure rebind: ${rebindError.message}`);
        if(rebound?.ok!==true)throw new Error('Server-side native token binding did not succeed');
      }
      const {data:afterAuth}=await db.auth.getSession();
      if(afterAuth?.session?.user?.id!==intendedUserId){
        // This registration belongs to an earlier login. Never mark it cached.
        return {ok:false,reason:'session_changed'};
      }
      nativePushLastSyncAt=Date.now();
      nativePushLastSyncedToken=current;
      nativePushLastSyncedUserId=intendedUserId;
      console.log('[NativePush] token synced for current signed-in user');
      return {ok:true,reason:'synced',token:current};
    }catch(err){
      console.warn('[NativePush] token sync failed',err);
      return {ok:false,reason:'sync_failed',error:err?.message||String(err)};
    }
  }

  async function ensureNativePushRegistration({force=false,requestPermission=false}={}){
    if(!isNativeMarketApp())return {ok:false,reason:'not_native_app'};
    if(nativePushRegistrationInFlight)return nativePushRegistrationInFlight;
    nativePushRegistrationInFlight=(async()=>{
      try{
        if(typeof window.marketNativeEnsurePushRegistration==='function'){
          const state=await window.marketNativeEnsurePushRegistration({force,requestPermission});
          if(state?.reason==='permission_denied')return state;
          if(state?.ok===false&&!window.marketNativeFcmToken)return state;
          // Give the bridge registration callback a brief moment to refresh the token.
          await new Promise(resolve=>setTimeout(resolve,200));
        }
      }catch(err){
        console.warn('[NativePush] native re-register bridge failed',err);
      }
      return await syncNativePushToken({force});
    })().finally(()=>{nativePushRegistrationInFlight=null;});
    return nativePushRegistrationInFlight;
  }

  window.marketIsNativeApp=isNativeMarketApp;
  window.marketEnsureNativePushRegistration=ensureNativePushRegistration;
  window.marketSyncNativePushToken=syncNativePushToken;

  window.addEventListener('market:native-push-registration',ev=>{
    const token=String(ev?.detail?.token||window.marketNativeFcmToken||'').trim();
    if(token)window.marketNativeFcmToken=token;
    setTimeout(()=>syncNativePushToken({token,force:true}),0);
  });

  window.addEventListener('market:native-push-received',ev=>{
    const notification=ev?.detail||{};
    const data=notification?.data||{};
    if(String(data?.test_push||'')==='1'){
      window.dispatchEvent(new CustomEvent('market:native-push-test-received',{detail:{data,notification}}));
      // The real-path test uses the same native new_order route; stop the
      // repeating test alert shortly after the first sound so it is not annoying.
      setTimeout(()=>{try{window.MarketNativeAlert?.stopAlert?.();}catch(_err){}},4500);
    }
  });

  // Re-check the current token after Android returns from background. This is
  // intentionally independent from Realtime channel lifecycle.
  window.addEventListener('focus',()=>{
    if(isNativeMarketApp())setTimeout(()=>ensureNativePushRegistration({force:false,requestPermission:false}),250);
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'&&isNativeMarketApp()){
      setTimeout(()=>ensureNativePushRegistration({force:false,requestPermission:false}),250);
    }
  });

  async function deactivateNativePushToken(){
    if(!db || !session?.user?.id) return;
    const token=String(window.marketNativeFcmToken||'').trim();
    if(!token) return;
    try{
      const {error}=await db.from('market_native_push_tokens')
        .update({is_active:false,updated_at:new Date().toISOString()})
        .eq('fcm_token',token)
        .eq('user_id',session.user.id);
      if(error) throw error;
      nativePushLastSyncAt=0;
      nativePushLastSyncedToken='';
      nativePushLastSyncedUserId='';
      console.log('[NativePush] token deactivated before sign-out');
    }catch(err){
      console.warn('[NativePush] token deactivate failed',err);
    }
  }


  // R8.8.15: Before sign-out, detach ONLY the current account from the current
  // browser/PWA endpoint. Keep the local PushManager subscription alive so a
  // different account on the same device can reuse/repair it after login.
  // This prevents a browser that previously used an Admin/Seller/Rider account
  // from continuing to receive that account's Push after logout.
  async function detachCurrentWebPushAccount(){
    if(!db || !session?.user?.id) return {ok:true,reason:'no_session'};
    try{
      if(window.marketIsNativeApp?.()) return {ok:true,reason:'native_uses_fcm'};
      if(!('serviceWorker' in navigator)||!('PushManager' in window)) return {ok:true,reason:'unsupported'};

      let sub=null;
      if(typeof window.marketGetPushSubscription==='function'){
        try{sub=await window.marketGetPushSubscription();}catch(_err){}
      }
      if(!sub){
        const reg=await navigator.serviceWorker.getRegistration('./')||await navigator.serviceWorker.getRegistration();
        sub=reg?await reg.pushManager.getSubscription():null;
      }
      if(!sub?.endpoint) return {ok:true,reason:'no_local_subscription'};

      const userId=session.user.id;
      const {error}=await db.from('market_push_subscriptions')
        .delete()
        .eq('user_id',userId)
        .eq('endpoint',sub.endpoint);
      if(error) throw error;

      console.log('[Push] current account detached from this browser before sign-out');
      return {ok:true,reason:'detached'};
    }catch(err){
      // Never block logout if Push cleanup cannot complete (for example offline).
      console.warn('[Push] current browser detach before sign-out failed',err);
      return {ok:false,reason:'detach_failed',error:err?.message||String(err)};
    }
  }

  async function cleanupCurrentDevicePushBeforeSignOut(){
    // Native FCM and Web/PWA Push are independent transports. Clean both while
    // the current authenticated user still has permission to update its rows.
    await deactivateNativePushToken();
    await detachCurrentWebPushAccount();
  }


  async function refreshAuth(){
    if(!db){ updateAccountUI(); return; }
    const {data}=await db.auth.getSession(); session=data.session;
    profile=null;
    if(session){
      const {data:p}=await db.from('market_profiles').select('*').eq('id',session.user.id).maybeSingle();profile=p;
      const metadataName=cleanDisplayName(session.user.user_metadata?.display_name||'');
      if(!cleanDisplayName(profile?.display_name)&&metadataName){
        try{await saveMyDisplayName(metadataName,{silent:true});}catch(err){console.warn('display name metadata sync skipped',err);}
      }
    }
    updateAccountUI();
    applyAdminCenterMode();
    fillProfileDisplayName();
    await loadAccountDeletionRequest();
    await loadMyRiderApplication();
    if(myRiderApplication?.status==='approved'&&myRiderOnline)startRiderJobRealtime(); else stopRiderJobRealtime();
    await loadFavorites();
    renderShops(); renderRecommended();
    if(session){
      await loadDashboard();
      // Dedicated seller page starts at the top; dashboard is no longer below the storefront.
      await ensureNativePushRegistration({force:false,requestPermission:false});
    }
  }

  let accountDeletionRequest=null;

  function accountDeletionStatusLabel(status){
    return ({
      pending:'⏳ ส่งคำขอลบบัญชีแล้ว — รอดำเนินการ',
      processing:'🔄 กำลังดำเนินการลบบัญชี',
      completed:'✅ ดำเนินการลบบัญชีแล้ว',
      cancelled:'↩️ ยกเลิกคำขอลบแล้ว'
    })[status]||'ยังไม่มีคำขอลบบัญชี';
  }

  function renderAccountDeletionStatus(){
    const status=$('accountDeletionStatus');
    const requestBtn=$('requestAccountDeletionBtn');
    const cancelBtn=$('cancelAccountDeletionBtn');
    const st=accountDeletionRequest?.status||'';
    if(status)status.textContent=accountDeletionStatusLabel(st);
    if(requestBtn){
      requestBtn.disabled=st==='pending'||st==='processing';
      requestBtn.textContent=st==='pending'||st==='processing'?'🗑️ มีคำขอลบอยู่แล้ว':'🗑️ ส่งคำขอลบบัญชี';
    }
    if(cancelBtn)cancelBtn.classList.toggle('hidden',st!=='pending');
  }

  async function loadAccountDeletionRequest(){
    accountDeletionRequest=null;
    if(!db||!session?.user?.id){renderAccountDeletionStatus();return null;}
    try{
      const {data,error}=await db.rpc('market_my_account_deletion_request');
      if(error)throw error;
      accountDeletionRequest=data&&typeof data==='object'&&!Array.isArray(data)&&data.status?data:null;
    }catch(err){
      // R8.4 SQL may not have been installed yet; keep the rest of the app usable.
      console.warn('[AccountDeletion] status unavailable',err?.message||err);
    }
    renderAccountDeletionStatus();
    return accountDeletionRequest;
  }

  async function submitAccountDeletionRequest(){
    if(!db||!session?.user?.id)return alert('กรุณาเข้าสู่ระบบก่อน');
    const ok=confirm('ยืนยันส่งคำขอลบบัญชีและข้อมูลที่เกี่ยวข้องใช่หรือไม่?\n\nบัญชีจะยังใช้งานได้ระหว่างรอดำเนินการ และข้อมูลธุรกรรมบางส่วนอาจต้องเก็บเท่าที่จำเป็นตามกฎหมายหรือเพื่อสิทธิของผู้ใช้อื่น');
    if(!ok)return;
    const btn=$('requestAccountDeletionBtn');
    if(btn)btn.disabled=true;
    try{
      const {data,error}=await db.rpc('market_request_account_deletion');
      if(error)throw error;
      accountDeletionRequest=data&&typeof data==='object'?data:null;
      renderAccountDeletionStatus();
      alert('ส่งคำขอลบบัญชีเรียบร้อยแล้ว ผู้ดูแลจะดำเนินการหลังตรวจสอบคำขอ');
    }catch(err){
      console.error('[AccountDeletion] request failed',err);
      alert('ส่งคำขอลบบัญชีไม่สำเร็จ: '+(err?.message||err));
      await loadAccountDeletionRequest();
    }finally{
      if(btn)btn.disabled=false;
      renderAccountDeletionStatus();
    }
  }

  async function cancelAccountDeletionRequest(){
    if(!db||!session?.user?.id)return;
    if(!confirm('ยกเลิกคำขอลบบัญชีที่ยังรอดำเนินการใช่หรือไม่?'))return;
    const btn=$('cancelAccountDeletionBtn');
    if(btn)btn.disabled=true;
    try{
      const {data,error}=await db.rpc('market_cancel_account_deletion_request');
      if(error)throw error;
      accountDeletionRequest=data&&typeof data==='object'?data:null;
      renderAccountDeletionStatus();
      alert('ยกเลิกคำขอลบบัญชีแล้ว');
    }catch(err){
      alert('ยกเลิกคำขอไม่สำเร็จ: '+(err?.message||err));
      await loadAccountDeletionRequest();
    }finally{if(btn)btn.disabled=false;}
  }


  // R8.5: Admin Center full-screen mode is opt-in only.
  // Normal storefront behavior remains untouched unless ?admin_center=1 is used.
  function isAdminCenterMode(){
    try{const p=new URLSearchParams(window.location.search);return !p.has('shop')&&p.get('admin_center')==='1';}
    catch(_err){return false;}
  }
  function isSellerDashboardMode(){
    try{const p=new URLSearchParams(window.location.search);return !p.has('shop')&&p.get('seller_dashboard')==='1';}
    catch(_err){return false;}
  }
  function applyAdminCenterMode(){
    const mode=isAdminCenterMode();
    document.body.classList.toggle('admin-center-mode',mode);
    if(!mode)document.body.classList.remove('admin-center-authorized');
    const gate=$('adminCenterGate');
    if(!mode){if(gate)gate.classList.add('hidden');return;}
    const signedIn=Boolean(session?.user?.id);
    const isAdmin=signedIn&&profile?.role==='admin';
    document.body.classList.toggle('admin-center-authorized',Boolean(mode&&isAdmin));
    if(gate)gate.classList.toggle('hidden',isAdmin);
    const title=$('adminCenterGateTitle'),text=$('adminCenterGateText');
    const login=$('adminCenterLoginBtn'),signOut=$('adminCenterSignOutBtn');
    if(!signedIn){
      if(title)title.textContent='ศูนย์ควบคุม Admin';
      if(text)text.textContent='กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแล';
      login?.classList.remove('hidden'); signOut?.classList.add('hidden');
      $('dashboard')?.classList.add('hidden');
      return;
    }
    if(!isAdmin){
      if(title)title.textContent='บัญชีนี้ไม่มีสิทธิ์ Admin';
      if(text)text.textContent='กรุณาออกจากระบบ แล้วเข้าสู่ระบบด้วยบัญชีผู้ดูแล';
      login?.classList.add('hidden'); signOut?.classList.remove('hidden');
      $('dashboard')?.classList.add('hidden');
      return;
    }
    $('dashboard')?.classList.remove('hidden');
  }

  function updateAccountUI(){
    document.body.classList.toggle('guest-session',!session);
    // Restore the Admin Center entry on the separate seller page (role-gated).
    $('sellerPageAdminBtn')?.classList.toggle('hidden',!session||profile?.role!=='admin');
    const accountBtn=$('accountBtn');
    const headerUserName=$('headerUserName');
    if(accountBtn){
      accountBtn.innerHTML=session
        ? '<span class="nav-ico">🏪</span><span class="nav-label">ร้านของฉัน</span>'
        : '<span class="nav-ico">👤</span><span class="nav-label">เข้าสู่ระบบ</span>';
    }
    if(headerUserName){
      headerUserName.textContent=session?(currentDisplayName()||'สมาชิก'):'';
      headerUserName.classList.toggle('hidden',!session);
      headerUserName.title=session?'แตะเพื่อแก้ไขชื่อ':'';
      headerUserName.setAttribute('role',session?'button':'status');
      headerUserName.tabIndex=session?0:-1;
    }
    $('dashboard').classList.toggle('hidden',!session);
    const favBtn=$('favoritesBtn'); if(favBtn)favBtn.classList.toggle('hidden',!session);
    const missionBtn=$('missionBtn'); if(missionBtn)missionBtn.classList.add('hidden');
    ensureCouponWalletUI();
    if(session)refreshMissionNav().catch(()=>{});
  }



  let adminDeletionSummary={pending:0,processing:0,completed:0,cancelled:0,open:0,total:0};

  function adminDeletionStatusLabel(status){
    return ({pending:'รอดำเนินการ',processing:'กำลังดำเนินการ',completed:'เสร็จแล้ว',cancelled:'ยกเลิกแล้ว'})[status]||status||'-';
  }

  function updateAdminDeletionSummaryUI(summary={}){
    adminDeletionSummary={...adminDeletionSummary,...(summary||{})};
    const pending=Math.max(0,Number(adminDeletionSummary.pending||0));
    const processing=Math.max(0,Number(adminDeletionSummary.processing||0));
    const open=Math.max(0,Number(adminDeletionSummary.open??(pending+processing)));
    const badge=$('adminDeletionPendingBadge');
    if(badge){
      badge.textContent=open?String(open):'';
      badge.classList.toggle('hidden',!open);
    }
    const btn=$('adminDeletionNavBtn');
    if(btn)btn.classList.toggle('has-alert',open>0);
    const home=$('adminDeletionHomeSummary');
    if(home)home.innerHTML=open
      ? `<b>🗑️ มีคำขอลบบัญชี ${open} รายการ</b><small class="muted">รอดำเนินการ ${pending} • กำลังดำเนินการ ${processing}</small>`
      : '<b>✅ ไม่มีคำขอลบบัญชีที่ค้างอยู่</b><small class="muted">คำขอใหม่จะแสดงที่เมนู “คำขอลบบัญชี”</small>';
  }

  async function loadAdminDeletionRowsFallback(){
    const {data,error}=await db
      .from('market_account_deletion_requests')
      .select('id,user_id,status,requested_at,updated_at,processing_started_at,completed_at,display_name,signup_method,admin_note,handled_by')
      .order('requested_at',{ascending:false});
    if(error)throw error;
    return Array.isArray(data)?data:[];
  }

  function adminDeletionSummaryFromRows(rows=[]){
    const summary={pending:0,processing:0,completed:0,cancelled:0,open:0,total:0};
    for(const r of rows){
      const st=String(r?.status||'');
      if(Object.prototype.hasOwnProperty.call(summary,st))summary[st]+=1;
      summary.total+=1;
      if(st==='pending'||st==='processing')summary.open+=1;
    }
    return summary;
  }

  async function loadAdminDeletionSummary(){
    if(!db||profile?.role!=='admin')return null;
    try{
      const {data,error}=await db.rpc('market_admin_account_deletion_summary');
      if(error)throw error;
      updateAdminDeletionSummaryUI(data||{});
      return data||{};
    }catch(rpcErr){
      console.warn('[AdminDeletion] summary RPC unavailable, using RLS fallback',rpcErr?.message||rpcErr);
      try{
        const rows=await loadAdminDeletionRowsFallback();
        const summary=adminDeletionSummaryFromRows(rows);
        updateAdminDeletionSummaryUI(summary);
        return summary;
      }catch(fallbackErr){
        console.warn('[AdminDeletion] summary fallback unavailable',fallbackErr?.message||fallbackErr);
        const home=$('adminDeletionHomeSummary');
        if(home)home.innerHTML=`<b>⚠️ ยังโหลดคำขอลบบัญชีไม่ได้</b><small class="muted">${esc(fallbackErr?.message||rpcErr?.message||'ตรวจสิทธิ์ Admin / RLS')}</small>`;
        return null;
      }
    }
  }

  function renderAdminDeletionRows(box,rows=[]){
    box.innerHTML=rows.length?rows.map(r=>{
      const name=r.profile_display_name||r.display_name||'ไม่ระบุชื่อ';
      const contact=r.email||r.phone||r.user_id||'-';
      const requested=r.requested_at?new Date(r.requested_at).toLocaleString('th-TH'):'-';
      const updated=r.updated_at?new Date(r.updated_at).toLocaleString('th-TH'):'-';
      const status=String(r.status||'');
      const statusClass=status==='pending'?'pending':status==='processing'?'processing':status==='completed'?'completed':'cancelled';
      let actions='';
      if(status==='pending')actions=`<button type="button" class="primary" data-deletion-admin-action="start" data-deletion-request-id="${esc(r.id)}">▶ เริ่มดำเนินการ</button><button type="button" class="secondary" data-deletion-admin-action="cancel" data-deletion-request-id="${esc(r.id)}">ยกเลิก/ปิดคำขอ</button>`;
      else if(status==='processing')actions=`<button type="button" class="secondary" data-deletion-admin-action="reopen" data-deletion-request-id="${esc(r.id)}">↩ กลับไปรอดำเนินการ</button><button type="button" class="secondary" data-deletion-admin-action="cancel" data-deletion-request-id="${esc(r.id)}">ยกเลิก/ปิดคำขอ</button>`;
      return `<article class="admin-deletion-card ${statusClass}">
        <div class="admin-deletion-head"><div><b>${esc(name)}</b><small class="muted">${esc(contact)}</small></div><span class="admin-deletion-status">${esc(adminDeletionStatusLabel(status))}</span></div>
        <div class="admin-deletion-meta"><span><b>วันที่ขอ:</b> ${esc(requested)}</span><span><b>อัปเดต:</b> ${esc(updated)}</span><span><b>วิธีสมัคร:</b> ${esc(r.signup_method||'-')}</span></div>
        <small class="muted" style="display:block;margin-top:7px;word-break:break-all">User ID: ${esc(r.user_id||'-')}</small>
        ${r.admin_note?`<div class="admin-deletion-note"><b>หมายเหตุ Admin:</b> ${esc(r.admin_note)}</div>`:''}
        ${actions?`<div class="admin-deletion-actions">${actions}</div>`:''}
      </article>`;
    }).join(''):'<p class="muted">ยังไม่มีคำขอลบบัญชี</p>';
  }

  async function loadAdminDeletionRequests(){
    const box=$('adminDeletionRequestList');
    if(!box||!db||profile?.role!=='admin')return;
    box.innerHTML='<p class="muted">กำลังโหลดคำขอลบบัญชี...</p>';
    let rows=[];
    try{
      const {data,error}=await db.rpc('market_admin_account_deletion_requests');
      if(error)throw error;
      rows=Array.isArray(data)?data:(data||[]);
    }catch(rpcErr){
      console.warn('[AdminDeletion] list RPC unavailable, using RLS fallback',rpcErr?.message||rpcErr);
      try{
        rows=await loadAdminDeletionRowsFallback();
      }catch(fallbackErr){
        box.innerHTML=`<p class="muted">โหลดคำขอไม่สำเร็จ: ${esc(fallbackErr?.message||rpcErr?.message||fallbackErr)}</p>`;
        return;
      }
    }
    renderAdminDeletionRows(box,rows);
    updateAdminDeletionSummaryUI(adminDeletionSummaryFromRows(rows));
  }

  async function updateAdminDeletionRequestFallback(requestId,action,note=null){
    const now=new Date().toISOString();
    let payload={handled_by:session?.user?.id||null,updated_at:now};
    let query=db.from('market_account_deletion_requests').update(payload).eq('id',requestId);
    if(action==='start'){
      payload={...payload,status:'processing',processing_started_at:now};
      query=db.from('market_account_deletion_requests').update(payload).eq('id',requestId).eq('status','pending');
    }else if(action==='reopen'){
      payload={...payload,status:'pending',processing_started_at:null};
      query=db.from('market_account_deletion_requests').update(payload).eq('id',requestId).eq('status','processing');
    }else if(action==='cancel'){
      payload={...payload,status:'cancelled'};
      if(note)payload.admin_note=note;
      query=db.from('market_account_deletion_requests').update(payload).eq('id',requestId).in('status',['pending','processing']);
    }else throw new Error('invalid action');
    const {data,error}=await query.select('id,status').maybeSingle();
    if(error)throw error;
    if(!data?.id)throw new Error('ไม่พบคำขอที่อยู่ในสถานะที่ดำเนินการได้');
    return data;
  }

  async function handleAdminDeletionRequest(requestId,action){
    if(!db||profile?.role!=='admin')return;
    const labels={start:'เริ่มดำเนินการคำขอนี้',reopen:'ย้ายคำขอกลับไปรอดำเนินการ',cancel:'ยกเลิก/ปิดคำขอนี้'};
    if(!confirm(`${labels[action]||'ดำเนินการ'} หรือไม่?`))return;
    let note=null;
    if(action==='cancel'){
      const entered=prompt('หมายเหตุการยกเลิก/ปิดคำขอ (เว้นว่างได้)','');
      if(entered===null)return;
      note=String(entered||'').trim().slice(0,1000)||null;
    }
    try{
      const {error}=await db.rpc('market_admin_update_account_deletion_request',{
        p_request_id:requestId,
        p_action:action,
        p_admin_note:note
      });
      if(error)throw error;
    }catch(rpcErr){
      console.warn('[AdminDeletion] update RPC unavailable, using RLS fallback',rpcErr?.message||rpcErr);
      try{
        await updateAdminDeletionRequestFallback(requestId,action,note);
      }catch(fallbackErr){
        alert('ดำเนินการคำขอลบบัญชีไม่สำเร็จ: '+friendlyAuthError(fallbackErr?.message||rpcErr?.message||String(fallbackErr)));
        return;
      }
    }
    await loadAdminDeletionRequests();
  }

  let adminActiveView='home';
  let adminPendingShops=[];
  let adminAllShops=[];
  let adminShopTab='approved'; // Show only public/active shops by default.
  const adminShopTabLabels={approved:'เปิดใช้งาน',pending:'รออนุมัติ',archived:'ปิดใช้งาน',rejected:'ไม่อนุมัติ'};
  function adminShopMatchesSearch(shop,query){
    if(!query)return true;
    const statusText=({pending:'รออนุมัติ pending',approved:'อนุมัติแล้ว approved',rejected:'ไม่อนุมัติ rejected',archived:'ปิดใช้งาน กู้คืน archived'})[shop?.status]||shop?.status||'';
    const searchable=[shop?.name,shop?.category?.name,shop?.phone,shop?.address,shop?.landmark,shop?.zone,statusText]
      .filter(Boolean).join(' ').toLocaleLowerCase('th');
    return searchable.includes(query);
  }
  function renderAdminShopLists(){
    const input=$('adminShopSearchInput');
    const query=String(input?.value||'').trim().toLocaleLowerCase('th');
    const all=adminAllShops.filter(shop=>shop.status===adminShopTab&&adminShopMatchesSearch(shop,query));
    const adminAllGrid=$('adminAllGrid'),status=$('adminShopSearchStatus'),clear=$('adminShopSearchClear');
    const counts={approved:0,pending:0,archived:0,rejected:0};
    for(const shop of adminAllShops){if(Object.prototype.hasOwnProperty.call(counts,shop.status))counts[shop.status]++;}
    document.querySelectorAll('[data-admin-shop-tab]').forEach(btn=>{
      const key=btn.dataset.adminShopTab;
      const active=key===adminShopTab;
      btn.classList.toggle('active',active);
      btn.setAttribute('aria-selected',String(active));
      const badge=btn.querySelector('[data-admin-shop-tab-count]');
      if(badge)badge.textContent=String(counts[key]||0);
    });
    if(adminAllGrid)adminAllGrid.innerHTML=all.length?all.map(s=>shopCard(s,true,'admin')).join(''):`<p>${query?'ไม่พบร้านที่ตรงกับคำค้นในสถานะนี้':'ไม่มีร้านในสถานะนี้'}</p>`;
    const tabName=adminShopTabLabels[adminShopTab]||'ร้านค้า';
    if(status)status.textContent=`${tabName} ${all.length}${query?` จาก ${counts[adminShopTab]||0}`:''} ร้าน • เลือกแท็บเพื่อดูสถานะอื่น`;
    if(clear)clear.classList.toggle('hidden',!query);
  }
  function adminViewHeader(title,subtitle=''){
    return `<div class="admin-view-head"><div><h3>${title}</h3>${subtitle?`<small class="muted">${subtitle}</small>`:''}</div><button type="button" class="ghost admin-back-home" data-admin-nav="home">← เมนู Admin</button></div>`;
  }
  function showAdminView(view='home'){
    const panel=$('adminPanel'); if(!panel)return;
    adminActiveView=view;
    panel.querySelectorAll('[data-admin-view]').forEach(el=>el.classList.toggle('hidden',el.dataset.adminView!==view));
    panel.querySelectorAll('[data-admin-nav]').forEach(btn=>btn.classList.toggle('active',btn.dataset.adminNav===view));
    const titles={home:'ศูนย์ควบคุม Admin',shops:'จัดการร้านค้า',reports:'รายงานรีวิว',deletions:'คำขอลบบัญชี',mission:'Mission',coupons:'คูปอง',delivery:'Delivery',riders:'Rider โครงการ',analytics:'สถิติ'};
    const t=$('dashboardTitle');if(t&&profile?.role==='admin')t.textContent=titles[view]||'ศูนย์ควบคุม Admin';
    if(view==='analytics'){ensureAdminSalesReportUI();loadAdminSalesReport();}
    if(view==='reports')loadAdminReviewReports().catch(()=>{});
    if(view==='deletions')loadAdminDeletionRequests().catch(()=>{});
    panel.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function ensureAdminControlCenter(){
    const panel=$('adminPanel');if(!panel||profile?.role!=='admin')return;
    if($('adminControlCenter'))return;

    const nav=document.createElement('div');nav.id='adminControlCenter';nav.className='admin-control-center';
    nav.innerHTML=`<div class="admin-control-title"><div><span class="eyebrow red">Admin</span><h3>ศูนย์ควบคุมระบบ</h3><small class="muted">เลือกเมนูที่ต้องการจัดการ ไม่ต้องเลื่อนหาทุกระบบในหน้าเดียว</small></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="secondary" id="adminMyShopBtn">🏪 ร้านของฉัน</button><button type="button" class="secondary" id="adminCenterModeToggle">${isAdminCenterMode()?'← กลับหน้าร้าน':'⛶ เปิด Admin เต็มหน้าจอ'}</button></div></div><div class="admin-control-grid">
      <button type="button" class="admin-control-btn active" data-admin-nav="home"><span class="ico">🏠</span><b>Dashboard</b><small>หน้าเมนูหลัก</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="shops"><span class="ico">🏪</span><b>ร้านค้า</b><small>อนุมัติและจัดการร้าน</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="reports"><span class="ico">🛡️</span><b>รายงานรีวิว</b><small>ตรวจ Report / ซ่อนรีวิว</small></button>
      <button type="button" class="admin-control-btn" id="adminDeletionNavBtn" data-admin-nav="deletions"><span class="ico">🗑️</span><b>คำขอลบบัญชี <span id="adminDeletionPendingBadge" class="admin-count-badge hidden"></span></b><small>ตรวจและเริ่มดำเนินการ</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="mission"><span class="ico">🎯</span><b>Mission</b><small>เปิดปิดและตั้งรางวัล</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="coupons"><span class="ico">🎟️</span><b>คูปอง</b><small>ทางลัดจัดการคูปอง</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="delivery"><span class="ico">🛵</span><b>Delivery</b><small>ควบคุมระบบจัดส่ง</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="riders"><span class="ico">👤</span><b>Rider โครงการ</b><small>รายชื่อและงานล่าสุด</small></button>
      <button type="button" class="admin-control-btn" data-admin-nav="analytics"><span class="ico">📊</span><b>สถิติ</b><small>ผู้เข้าชมและร้านยอดนิยม</small></button>
    </div>`;
    panel.prepend(nav);

    const delivery=$('deliverySystemForm')?.closest('section');
    const riders=$('adminRiderForm')?.closest('section');
    const mission=$('missionRewardForm')?.closest('section');
    const analytics=panel.querySelector('.analytics-panel');
    if(delivery){delivery.dataset.adminView='delivery';delivery.insertAdjacentHTML('afterbegin',adminViewHeader('🛵 Delivery','สวิตช์ควบคุม Delivery ทั้งระบบ'));}
    if(riders){riders.dataset.adminView='riders';riders.insertAdjacentHTML('afterbegin',adminViewHeader('👤 Rider โครงการ','ทะเบียน Rider เบอร์ติดต่อ และงานล่าสุด'));}
    if(mission){mission.dataset.adminView='mission';mission.insertAdjacentHTML('afterbegin',adminViewHeader('🎯 Mission','ตั้งค่ากิจกรรมและรางวัล Mission'));}
    if(analytics){analytics.dataset.adminView='analytics';analytics.insertAdjacentHTML('afterbegin',adminViewHeader('📊 สถิติ','เลือกดูวันนี้ 7 วัน 30 วัน หรือทั้งหมด'));}

    const pending=$('pendingGrid'),all=$('adminAllGrid');
    if(pending&&all){
      const children=Array.from(panel.children);const start=children.indexOf(pending.previousElementSibling);const end=children.indexOf(all);
      if(start>=0&&end>=start){
        const wrap=document.createElement('section');
        wrap.dataset.adminView='shops';
        wrap.className='admin-shops-view';
        wrap.innerHTML=adminViewHeader('🏪 ร้านค้า','เลือกสถานะร้านที่ต้องการจัดการ โดยไม่ต้องแสดงทุกร้านพร้อมกัน')+`
          <div class="admin-shop-status-tabs" role="tablist" aria-label="สถานะร้านค้า">
            <button type="button" role="tab" aria-controls="adminAllGrid" aria-selected="true" class="active" data-admin-shop-tab="approved">✅ เปิดใช้งาน <span data-admin-shop-tab-count="approved">0</span></button>
            <button type="button" role="tab" aria-controls="adminAllGrid" aria-selected="false" data-admin-shop-tab="pending">⏳ รออนุมัติ <span data-admin-shop-tab-count="pending">0</span></button>
            <button type="button" role="tab" aria-controls="adminAllGrid" aria-selected="false" data-admin-shop-tab="archived">🗃️ ปิดใช้งาน <span data-admin-shop-tab-count="archived">0</span></button>
            <button type="button" role="tab" aria-controls="adminAllGrid" aria-selected="false" data-admin-shop-tab="rejected">❌ ไม่อนุมัติ <span data-admin-shop-tab-count="rejected">0</span></button>
          </div>
          <div class="admin-shop-search"><label for="adminShopSearchInput">ค้นหาร้านค้าในแท็บนี้</label><div class="admin-shop-search-row"><input id="adminShopSearchInput" type="search" autocomplete="off" placeholder="ชื่อร้าน หมวดหมู่ เบอร์โทร หรือที่อยู่"><button id="adminShopSearchClear" type="button" class="secondary hidden">ล้างคำค้น</button></div><small id="adminShopSearchStatus" class="muted" aria-live="polite"></small></div>`;
        panel.insertBefore(wrap,children[start]);
        for(let i=start;i<=end;i++)wrap.appendChild(children[i]);
        // Legacy duplicate headings and pending list are replaced by one tabbed grid.
        const oldPendingHeading=pending.previousElementSibling;
        const oldAllDescription=all.previousElementSibling;
        const oldAllHeading=oldAllDescription?.previousElementSibling;
        for(const el of [oldPendingHeading,pending,oldAllHeading,oldAllDescription])el?.classList.add('hidden');
        all.setAttribute('role','tabpanel');
        wrap.addEventListener('click',ev=>{
          const btn=ev.target.closest('[data-admin-shop-tab]');
          if(!btn||!wrap.contains(btn))return;
          adminShopTab=btn.dataset.adminShopTab;
          renderAdminShopLists();
        });
        $('adminShopSearchInput')?.addEventListener('input',renderAdminShopLists);
        $('adminShopSearchClear')?.addEventListener('click',()=>{
          const input=$('adminShopSearchInput');
          if(input){input.value='';input.focus();}
          renderAdminShopLists();
        });
      }
    }

    const reports=document.createElement('section');reports.dataset.adminView='reports';reports.className='admin-review-reports-view';reports.innerHTML=adminViewHeader('🛡️ รายงานรีวิว','ตรวจสอบรีวิวที่ผู้ใช้รายงาน และซ่อนจากสาธารณะเมื่อจำเป็น')+`<div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button type="button" class="secondary" id="adminReviewReportRefreshBtn">↻ รีเฟรช</button></div><div id="adminReviewReportList"><p class="muted">กดรีเฟรชเพื่อโหลดรายงาน</p></div>`;panel.appendChild(reports);$('adminReviewReportRefreshBtn')?.addEventListener('click',loadAdminReviewReports);$('adminReviewReportList')?.addEventListener('click',ev=>{const b=ev.target.closest('[data-review-report-action]');if(b)handleAdminReviewReport(b.dataset.reportId,b.dataset.reviewReportAction);});

    const deletions=document.createElement('section');deletions.dataset.adminView='deletions';deletions.className='admin-deletion-view';deletions.innerHTML=adminViewHeader('🗑️ คำขอลบบัญชี','ดูคำขอจากผู้ใช้และเปลี่ยนสถานะโดยไม่ลบข้อมูลอัตโนมัติ')+`<div class="admin-deletion-warning"><b>ขั้นตอนนี้ยังไม่ลบบัญชีจริง</b><p>ปุ่ม “เริ่มดำเนินการ” ใช้ล็อกคำขอไม่ให้ผู้ใช้ถอนเองระหว่างตรวจสอบเท่านั้น การลบข้อมูลและ Auth User จะทำด้วยกระบวนการ server-side แยกต่างหากภายหลัง</p></div><div style="display:flex;justify-content:flex-end;margin:12px 0"><button type="button" class="secondary" id="adminDeletionRefreshBtn">↻ รีเฟรช</button></div><div id="adminDeletionRequestList"><p class="muted">กดรีเฟรชเพื่อโหลดคำขอ</p></div>`;panel.appendChild(deletions);$('adminDeletionRefreshBtn')?.addEventListener('click',loadAdminDeletionRequests);$('adminDeletionRequestList')?.addEventListener('click',ev=>{const b=ev.target.closest('[data-deletion-admin-action]');if(b)handleAdminDeletionRequest(b.dataset.deletionRequestId,b.dataset.deletionAdminAction);});

    const coupon=document.createElement('section');coupon.dataset.adminView='coupons';coupon.className='admin-coupon-view';coupon.innerHTML=adminViewHeader('🎟️ คูปอง','ระบบคูปองใช้จุดจัดการเดิมเพื่อไม่เปลี่ยน logic ที่ใช้งานอยู่')+`<div class="admin-home-note"><b>จัดการคูปองจากจุดเดิมได้เหมือนเดิม</b><p class="muted">คูปอง Mission ตั้งจากหน้า Mission ส่วนคูปองร้านค้าสร้างจาก “จัดการโปรโมชั่น” ของร้านนั้น</p><div class="admin-coupon-links"><button type="button" class="secondary" data-admin-nav="mission">🎯 ไปตั้งคูปอง Mission</button><button type="button" class="secondary" data-admin-nav="shops">🏪 ไปเลือกร้านและจัดการโปรโมชั่น</button></div></div>`;panel.appendChild(coupon);

    const home=document.createElement('section');home.dataset.adminView='home';home.className='admin-home-view';home.innerHTML=`<div id="adminDeletionHomeSummary" class="admin-home-note admin-deletion-home-summary"><b>กำลังตรวจคำขอลบบัญชี...</b></div><div class="admin-home-note" style="margin-top:12px"><b>เลือกเมนูด้านบนเพื่อจัดการระบบ</b><p class="muted" style="margin-bottom:0">แต่ละฟังก์ชันถูกแยกเป็นหน้าควบคุมภายใน Admin เดียวกัน ข้อมูลและฟังก์ชันเดิมยังใช้ชุดเดิมทั้งหมด</p></div>`;nav.insertAdjacentElement('afterend',home);

    panel.addEventListener('click',ev=>{const b=ev.target.closest('[data-admin-nav]');if(b){ev.preventDefault();showAdminView(b.dataset.adminNav||'home');}});
    $('adminMyShopBtn')?.addEventListener('click',()=>{window.location.href='./?seller_dashboard=1';});
    $('adminCenterModeToggle')?.addEventListener('click',()=>{window.location.href=isAdminCenterMode()?'./':'admin.html';});
    const requestedAdminView=(()=>{try{return new URLSearchParams(window.location.search).get('admin_view')||'home';}catch(_){return 'home';}})();
    showAdminView(['home','shops','reports','deletions','mission','coupons','delivery','riders','analytics'].includes(requestedAdminView)?requestedAdminView:'home');
    loadAdminDeletionSummary().catch(()=>{});
  }

  // Shop visibility is per owner, never a public publishing-status change.
  // Rejected and owner-cancelled applications are automatically omitted from
  // the active list; the owner can still review them in the hidden/history area.
  let ownerShopPreferences=[];
  function ownerShopPref(id){return ownerShopPreferences.find(x=>String(x.shop_id)===String(id));}
  function ownerShopHidden(s){return s.status==='rejected'||Boolean(ownerShopPref(s.id)?.hidden_at);}
  async function loadOwnerShopPrefs(){
    const {data,error}=await db.from('market_shop_owner_preferences')
      .select('shop_id,hidden_at,cancelled_at').eq('owner_id',session.user.id);
    if(error)throw new Error('โหลดการตั้งค่าร้านไม่สำเร็จ: '+error.message+' (ต้องติดตั้ง SQL ในแพ็กเกจก่อน)');
    ownerShopPreferences=data||[];
  }
  async function updateOwnerShopVisibility(id,action){
    if(!db||!session)return alert('กรุณาเข้าสู่ระบบ');
    const shop=ownerVisibleShopRows.find(x=>String(x.id)===String(id));
    if(!shop||shop.owner_id!==session.user.id)return alert('ไม่มีสิทธิ์จัดการร้านนี้');
    const isCancel=action==='cancel';
    if(isCancel&&shop.status!=='pending')return alert('ยกเลิกคำขอได้เฉพาะร้านที่รออนุมัติ');
    if(!isCancel&&action==='hide'&&shop.status==='pending')return alert('ร้านรออนุมัติต้องใช้ปุ่มยกเลิกคำขอ');
    const message=isCancel
      ?`ต้องการยกเลิกคำขอสมัครร้าน “${shop.name}” หรือไม่?\n\nร้านจะออกจากรายการรออนุมัติของ Admin และถูกซ่อนจากหน้าร้านของฉัน แต่ยังมีประวัติให้ตรวจสอบ` 
      :action==='hide'?`ต้องการซ่อนร้าน “${shop.name}” จากรายการของคุณหรือไม่?\n\nร้านยังเปิดขายตามสถานะเดิม และสามารถนำกลับมาแสดงได้`:
      `ต้องการนำร้าน “${shop.name}” กลับมาแสดงในร้านของฉันหรือไม่?`;
    if(!confirm(message))return;
    try{
      const {error}=await db.rpc('market_owner_manage_shop_list',{
        p_shop_id:id,p_action:action
      });
      if(error)throw error;
      await loadDashboard();
      if(isCancel){await loadShopIndex();await loadPublicShops({reset:true});}
      showNotice(isCancel?'ยกเลิกคำขอและซ่อนร้านแล้ว':action==='hide'?'ซ่อนร้านแล้ว':'นำร้านกลับมาแสดงแล้ว');
    }catch(e){alert('ดำเนินการไม่สำเร็จ: '+friendlyAuthError(e?.message||String(e)));}
  }
  let ownerVisibleShopRows=[];
  function renderOwnerShopLists(){
    const main=$('myShopGrid'),history=$('ownerHiddenShopsGrid'),wrapper=$('ownerHiddenShopsSection');
    if(!main)return;
    const active=ownerVisibleShopRows.filter(s=>!ownerShopHidden(s));
    const hidden=ownerVisibleShopRows.filter(s=>ownerShopHidden(s));
    main.innerHTML=active.length?active.map(s=>shopCard(s,true,'mine')).join(''):'<p>ไม่มีร้านในรายการหลัก</p>';
    if(wrapper){
      wrapper.classList.toggle('hidden',!hidden.length);
      const count=$('ownerHiddenShopsCount');if(count)count.textContent=String(hidden.length);
    }
    if(history)history.innerHTML=hidden.map(s=>`<article class="card" data-id="${esc(s.id)}" style="padding:16px">
      <h3>${esc(s.name)}</h3><p class="muted">${s.status==='rejected'?(ownerShopPref(s.id)?.cancelled_at?'ยกเลิกคำขอโดยเจ้าของ':'Admin ไม่อนุมัติ'):s.status==='approved'?'ร้านได้รับอนุมัติแล้ว (ซ่อนเฉพาะรายการของฉัน)':'สถานะ: '+esc(s.status)}</p>
      ${s.status==='rejected'?'<small class="muted">เก็บไว้เป็นประวัติคำขอ ไม่สามารถนำคำขอที่ยกเลิกหรือถูกปฏิเสธกลับเข้าสู่สถานะรออนุมัติด้วยปุ่มนี้</small>':`<button type="button" class="secondary" data-action="owner-show-shop">นำกลับมาแสดง</button>`}
    </article>`).join('');
  }
  async function loadDashboard(){
    if(!db||!session)return;
    const {data:mine,error}=await db.from('market_shops').select('*, category:market_categories(id,name,icon)').eq('owner_id',session.user.id).order('created_at',{ascending:false});
    if(error) showNotice(error.message,true);
    ownerVisibleShopRows=mine||[];
    try{await loadOwnerShopPrefs();renderOwnerShopLists();}
    catch(preferenceError){
      // Fail closed: never show private/rejected shops as active when settings fail.
      ownerShopPreferences=[];
      $('myShopGrid').innerHTML='<p>ไม่สามารถโหลดรายการร้านที่ซ่อนได้ กรุณาติดต่อผู้ดูแลเพื่อติดตั้ง SQL ก่อนใช้งานฟังก์ชันนี้</p>';
      showNotice(preferenceError.message,true);
    }
    const sellerDashboardMode=isSellerDashboardMode();
    $('adminPanel').classList.toggle('hidden',profile?.role!=='admin'||sellerDashboardMode);
    const dashboardTitle=$('dashboardTitle');
    if(dashboardTitle&&sellerDashboardMode)dashboardTitle.textContent='ร้านของฉัน';
    if(profile?.role==='admin'&&!sellerDashboardMode){
      ensureAdminControlCenter();
      loadAnalyticsDashboard(analyticsPeriod);
      loadRiderAdminPanel();
      const [{data:pending,error:pendingError},{data:allShops,error:allShopsError},{data:deliveryAccess,error:deliveryAccessError},{data:ownerPrefs,error:ownerPrefsError}]=await Promise.all([
        db.from('market_shops').select('*, category:market_categories(id,name,icon)').eq('status','pending').order('created_at'),
        db.from('market_shops').select('*, category:market_categories(id,name,icon)').order('created_at',{ascending:false}),
        db.rpc('market_admin_list_order_shop_access'),
        db.from('market_shop_owner_preferences').select('shop_id,cancelled_at')
      ]);
      if(pendingError)showNotice(pendingError.message,true);
      if(allShopsError)showNotice(allShopsError.message,true);
      if(deliveryAccessError)console.warn('Delivery access:',deliveryAccessError.message);
      if(ownerPrefsError)console.warn('Shop preference audit:',ownerPrefsError.message);
      const cancelledShopIds=new Set((ownerPrefs||[]).filter(x=>x.cancelled_at).map(x=>String(x.shop_id)));
      const accessMap=new Map((deliveryAccess||[]).map(x=>[String(x.shop_id),Boolean(x.enabled)]));
      const withAccess=(allShops||[]).map(s=>({...s,owner_cancelled:cancelledShopIds.has(String(s.id)),delivery_access_known:true,delivery_access_enabled:accessMap.get(String(s.id))===true}));
      adminPendingShops=(pending||[]).map(s=>({...s,delivery_access_known:true,delivery_access_enabled:false}));
      adminAllShops=withAccess;
      renderAdminShopLists();
      loadMissionRewardAdmin().catch(()=>{});
      loadDeliverySystemAdmin().catch(()=>{});
    }
  }

  async function uploadCover(file, shopId){
    return uploadCompressedImage(file,'shop-images',`${session.user.id}/${shopId}`,{maxWidth:1400,maxHeight:1400,maxBytes:700*1024});
  }

  function useCurrentLocationForShop(){
    const form=$('shopForm'), btn=$('useCurrentShopLocationBtn'), status=$('shopLocationStatus');
    if(!form)return;
    if(!navigator.geolocation){if(status)status.textContent='อุปกรณ์นี้ไม่รองรับการระบุตำแหน่ง';return;}
    if(btn){btn.disabled=true;btn.textContent='กำลังหาตำแหน่ง...';}
    if(status)status.textContent='กำลังอ่าน GPS ของอุปกรณ์ กรุณาอยู่ใกล้ตำแหน่งร้าน';
    navigator.geolocation.getCurrentPosition(pos=>{
      const lat=Number(pos.coords.latitude), lng=Number(pos.coords.longitude), accuracy=Math.round(pos.coords.accuracy||0);
      if(form.elements.latitude)form.elements.latitude.value=lat.toFixed(7);
      if(form.elements.longitude)form.elements.longitude.value=lng.toFixed(7);
      if(status)status.textContent=`บันทึกตำแหน่งแล้ว${accuracy?` • ความแม่นยำประมาณ ±${accuracy} เมตร`:''} กรุณาตรวจสอบก่อนกดบันทึกร้าน`;
      if(btn){btn.disabled=false;btn.textContent='✓ ใช้ตำแหน่งนี้แล้ว';}
    },err=>{
      const msg=err.code===1?'ยังไม่ได้อนุญาตให้ใช้ตำแหน่ง':err.code===2?'ไม่พบตำแหน่ง กรุณาเปิด GPS / Location Services':'ค้นหาตำแหน่งนานเกินไป กรุณาลองใหม่';
      if(status)status.textContent=msg;
      if(btn){btn.disabled=false;btn.textContent='📍 ใช้ตำแหน่งปัจจุบันของฉัน';}
      window.KBLocationHelp?.show({error:err,retry:useCurrentLocationForShop,context:'การปักหมุดร้าน'});
    },{enableHighAccuracy:true,timeout:12000,maximumAge:0});
  }

  async function submitShop(ev){
    ev.preventDefault();
    if(!db)return alert('ยังไม่ได้ตั้งค่า Supabase ใน config.js');
    if(!session){closeModal('shopModal');openModal('authModal');return;}
    const form=ev.currentTarget, fd=new FormData(form);
    const existingId=String(fd.get('id')||'').trim();
    const id=existingId||crypto.randomUUID();
    const file=fd.get('cover');
    let existingShop=null;
    if(existingId){
      const {data:existingData,error:existingError}=await db.from('market_shops').select('*').eq('id',existingId).maybeSingle();
      if(existingError)return alert('โหลดข้อมูลร้านเดิมไม่สำเร็จ: '+existingError.message);
      existingShop=existingData;
      if(!existingShop)return alert('ไม่พบร้านที่ต้องการแก้ไข');
      if(profile?.role!=='admin'&&existingShop.owner_id!==session.user.id)return alert('คุณไม่มีสิทธิ์แก้ไขร้านนี้');
    }
    const oldCoverUrl=existingShop?.cover_url||'';
    const ownerId=existingShop?.owner_id||session.user.id;
    const payload={name:String(fd.get('name')||'').trim(),category_id:fd.get('category_id'),description:fd.get('description')||null,address:fd.get('address')||null,zone:fd.get('zone')||null,lock_number:fd.get('lock_number')||null,floor:fd.get('floor')||null,landmark:fd.get('landmark')||null,phone:fd.get('phone')||null,email:fd.get('email')||null,line:fd.get('line')||null,facebook:fd.get('facebook')||null,tiktok:fd.get('tiktok')||null,instagram:fd.get('instagram')||null,website:fd.get('website')||null,latitude:fd.get('latitude')?Number(fd.get('latitude')):null,longitude:fd.get('longitude')?Number(fd.get('longitude')):null,opening_hours:readOpeningHours(form),temporarily_closed:form.elements.temporarily_closed.checked,open_24_hours:form.elements.open_24_hours.checked,delivery:form.elements.delivery.checked,lineman:form.elements.lineman.checked,grab:form.elements.grab.checked,shopeefood:form.elements.shopeefood.checked,lineman_url:fd.get('lineman_url')||null,grab_url:fd.get('grab_url')||null,shopeefood_url:fd.get('shopeefood_url')||null,qr_payment:form.elements.qr_payment.checked,card_payment:form.elements.card_payment.checked,parking:form.elements.parking.checked,pet_friendly:form.elements.pet_friendly.checked,wheelchair_accessible:form.elements.wheelchair_accessible.checked,owner_id:ownerId};
    const btn=form.querySelector('button[type=submit]');btn.disabled=true;btn.textContent='กำลังบันทึก...';
    try{
      if(file&&file.size)payload.cover_url=await uploadCover(file,id);
      let result;
      if(existingId){
        let updateQuery=db.from('market_shops').update(payload).eq('id',existingId);
        if(profile?.role!=='admin')updateQuery=updateQuery.eq('owner_id',session.user.id);
        result=await updateQuery;
      }else{
        result=await db.from('market_shops').insert({...payload,id,status:'pending'});
      }
      if(result.error){if(payload.cover_url)await removeStoredImage(payload.cover_url,'shop-images');throw result.error;}
      if(payload.cover_url&&oldCoverUrl&&payload.cover_url!==oldCoverUrl)await removeStoredImage(oldCoverUrl,'shop-images');
      if(payload.cover_url)await cleanupOldShopCoverFiles(payload.cover_url);
      form.reset();closeModal('shopModal');
      showNotice(existingId?'บันทึกการแก้ไขแล้ว สถานะการอนุมัติเดิมยังคงอยู่':'เพิ่มร้านแล้ว และกำลังรอแอดมินตรวจสอบ');
      await loadShopIndex();
      await Promise.all([loadDashboard(),loadPublicShops({reset:true})]);
    }catch(err){alert('บันทึกไม่สำเร็จ: '+friendlyAuthError(err.message));}
    finally{btn.disabled=false;btn.textContent='บันทึกข้อมูลร้าน';}
  }

  async function editShop(id){
    const {data,error}=await db.from('market_shops').select('*').eq('id',id).single();if(error)return alert(error.message);
    if(profile?.role!=='admin'&&data.owner_id!==session?.user?.id)return alert('คุณไม่มีสิทธิ์แก้ไขร้านนี้');
    const f=$('shopForm');Object.entries(data).forEach(([k,v])=>{if(!f.elements[k]||k==='cover'||k==='opening_hours')return;if(f.elements[k].type==='checkbox')f.elements[k].checked=Boolean(v);else f.elements[k].value=v??'';});fillOpeningHours(f,data.opening_hours||{});$('shopFormTitle').textContent=profile?.role==='admin'&&data.owner_id!==session?.user?.id?'แก้ไขข้อมูลร้าน (Admin)':'แก้ไขข้อมูลร้าน';openModal('shopModal');
  }
  async function setFeatured(id,featured){
    const {error}=await db.from('market_shops').update({featured}).eq('id',id);
    if(error)return alert(error.message);
    await loadShopIndex();
      await Promise.all([loadDashboard(),loadPublicShops({reset:true})]);
    renderRecommended();
  }

  async function setStatus(id,status){
    if(!db||!session)return alert('กรุณาเข้าสู่ระบบก่อน');
    const label=status==='approved'?'อนุมัติร้าน':status==='rejected'?'ไม่อนุมัติร้าน':'อัปเดตสถานะ';
    const {data,error}=await db
      .from('market_shops')
      .update({status})
      .eq('id',id)
      .select('id,name,status')
      .maybeSingle();
    if(error)return alert(`${label}ไม่สำเร็จ: ${friendlyAuthError(error.message)}`);
    if(!data||data.status!==status)return alert(`${label}ไม่สำเร็จ ระบบไม่ได้เปลี่ยนสถานะ กรุณาตรวจสอบสิทธิ์ Admin และ RLS`);
    showNotice(`${label}สำเร็จ: ${data.name}`);
    await loadShopIndex();
      await Promise.all([loadDashboard(),loadPublicShops({reset:true})]);
  }

  // Admin-only, reversible shop archival. The RPC checks the role and active orders
  // on the server; this UI never deletes the shop, products, reviews or order history.
  async function setAdminShopArchived(id,archived,button){
    if(!db||!session||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    const shop=adminAllShops.find(s=>String(s.id)===String(id));
    if(!shop)return alert('ไม่พบร้านในรายการ Admin กรุณารีเฟรช');
    if(archived&&shop.status!=='approved')return alert('ปิดใช้งานได้เฉพาะร้านที่เผยแพร่แล้ว');
    if(!archived&&shop.status!=='archived')return alert('ร้านนี้ไม่ได้อยู่ในสถานะปิดใช้งาน');
    const message=archived
      ?`ยืนยันปิดใช้งานร้าน “${shop.name}” หรือไม่?\n\nร้านจะหายจากหน้าร้านค้าที่ลูกค้าเลือกซื้อได้ตามปกติ แต่สินค้า รีวิว และออเดอร์เก่าจะยังอยู่ทั้งหมด\n\nสามารถกู้คืนร้านได้ภายหลัง`
      :`ยืนยันกู้คืนร้าน “${shop.name}” หรือไม่?\n\nร้านจะกลับมาแสดงต่อสาธารณะอีกครั้ง`;
    if(!confirm(message))return;
    const previousLabel=button?.textContent;
    if(button){button.disabled=true;button.textContent='กำลังบันทึก...';}
    try{
      const {data,error}=await db.rpc('market_admin_set_shop_archived',{
        p_shop_id:id,p_archived:archived
      });
      if(error)throw error;
      const targetStatus=archived?'archived':'approved';
      if(data?.ok!==true||data?.shop_status!==targetStatus)throw new Error('ระบบไม่ยืนยันสถานะร้าน กรุณาตรวจสอบอีกครั้ง');
      showNotice(`${archived?'ปิดใช้งาน':'กู้คืน'}ร้าน “${shop.name}” เรียบร้อยแล้ว`);
      await loadShopIndex();
      await Promise.all([loadDashboard(),loadPublicShops({reset:true})]);
    }catch(err){
      alert(`ไม่สามารถ${archived?'ปิดใช้งาน':'กู้คืน'}ร้านได้: ${friendlyAuthError(err?.message||String(err))}`);
    }finally{
      if(button){button.disabled=false;button.textContent=previousLabel;}
    }
  }


  // v0.5.22.8 COUPON WALLET / PUBLIC CLAIM MODULE
  function walletStatusLabel(v){return v==='used'?'ใช้แล้ว':v==='locked'?'กำลังใช้กับออเดอร์':v==='expired'?'หมดอายุ':'พร้อมใช้';}
  async function loadPublicShopCoupons(shopId){
    const box=$('shopPublicCouponBox');if(!box||!db)return;
    box.innerHTML='';
    const {data,error}=await db.rpc('market_public_shop_coupons',{p_shop_id:shopId});if(error){console.warn('coupon list',error);return;}
    const list=Array.isArray(data)?data:[];if(!list.length)return;
    box.innerHTML=`<div style="margin:14px 0 4px"><b>🎟️ คูปองร้านค้า</b><div style="display:grid;gap:8px;margin-top:8px">${list.map(c=>`<div style="border:1px dashed #bbb;border-radius:12px;padding:10px;display:flex;justify-content:space-between;gap:10px;align-items:center"><div><b>${esc(c.title)}</b><div>${esc(c.discount_label||'')} ${Number(c.min_spend||0)>0?`· ขั้นต่ำ ${Number(c.min_spend)} บาท`:''}</div><small class="muted">${esc(couponChannelLabel(c.channel))} · ${c.usage_frequency==='daily'?'ทุกวัน วันละ 1 ครั้ง':'ใช้ได้ครั้งเดียว'}${c.ends_at?' · ถึง '+new Date(c.ends_at).toLocaleDateString('th-TH'):''}</small></div><button type="button" class="${c.claimed?'ghost':'primary'}" data-claim-coupon="${esc(c.id)}" ${c.claimed?'disabled':''}>${c.claimed?'✓ เก็บแล้ว':'🎟️ เก็บคูปอง'}</button></div>`).join('')}</div></div>`;
  }
  async function claimShopCoupon(id){
    if(!session){openModal('authModal');return alert('กรุณาเข้าสู่ระบบก่อนเก็บคูปอง');}
    const {error}=await db.rpc('market_claim_coupon',{p_coupon_id:id});if(error)return alert(error.message||'เก็บคูปองไม่สำเร็จ');
    const box=$('shopPublicCouponBox'),shopId=box?.dataset?.shopCoupons;if(shopId)await loadPublicShopCoupons(shopId);showNotice('เก็บคูปองไว้ในคูปองของฉันแล้ว');
  }
  function ensureCouponWalletUI(){
    if(!$('couponWalletBtn')){const b=document.createElement('button');b.id='couponWalletBtn';b.className='ghost hidden header-shortcut';b.type='button';b.innerHTML='<span class="nav-ico">🎟️</span><span class="nav-label">คูปองของฉัน</span>';const account=$('accountBtn');account?.parentNode?.insertBefore(b,account);b.addEventListener('click',openCouponWallet);}
    if(!$('couponWalletModal')){const m=document.createElement('div');m.id='couponWalletModal';m.className='modal hidden';m.innerHTML=`<div class="backdrop" data-close="couponWalletModal"></div><div class="modal-card"><button class="close" data-close="couponWalletModal">×</button><div class="section-head"><div><span class="eyebrow red">บัญชีของฉัน</span><h2>🎟️ คูปองของฉัน</h2></div></div><div id="couponWalletTabs" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><button type="button" class="ghost" data-wallet-filter="available">พร้อมใช้</button><button type="button" class="ghost" data-wallet-filter="locked">กำลังใช้</button><button type="button" class="ghost" data-wallet-filter="used">ใช้แล้ว</button><button type="button" class="ghost" data-wallet-filter="expired">หมดอายุ</button></div><div id="couponWalletList"></div></div>`;document.body.appendChild(m);}
    $('couponWalletBtn')?.classList.toggle('hidden',!session);
  }
  let couponWalletCache=[],couponWalletFilter='available';
  async function openCouponWallet(){if(!session){openModal('authModal');return;}ensureCouponWalletUI();openModal('couponWalletModal');const box=$('couponWalletList');box.innerHTML='<p>กำลังโหลดคูปอง...</p>';try{await db.rpc('market_sync_mission_coupon_claim');}catch(syncErr){console.warn('mission coupon sync skipped',syncErr);}const {data,error}=await db.rpc('market_my_coupon_wallet');if(error){console.error('coupon wallet',error);box.innerHTML=`<p>โหลดคูปองไม่สำเร็จ</p><small class="muted">${esc(error.message||'กรุณาตรวจ SQL คูปอง')}</small>`;return;}couponWalletCache=Array.isArray(data)?data:[];renderCouponWallet();}
  function renderCouponWallet(){const box=$('couponWalletList');if(!box)return;const list=couponWalletCache.filter(c=>c.wallet_status===couponWalletFilter);box.innerHTML=list.length?`<div style="display:grid;gap:10px">${list.map(c=>`<article style="border:1px solid #ddd;border-radius:14px;padding:12px"><div style="display:flex;justify-content:space-between;gap:10px"><div><b>${esc(c.title)}</b><div>${esc(c.discount_label||'')}</div><small class="muted">${esc(c.shop_name||'ร้านค้าในตลาด')} · ${esc(couponChannelLabel(c.channel))} · ${c.usage_frequency==='daily'?'ทุกวัน วันละ 1 ครั้ง':'ใช้ได้ครั้งเดียว'}</small></div><strong>${walletStatusLabel(c.wallet_status)}</strong></div>${Number(c.min_spend||0)>0?`<small>ยอดขั้นต่ำ ${Number(c.min_spend)} บาท</small>`:''}${c.ends_at?`<small style="display:block">หมดอายุ ${new Date(c.ends_at).toLocaleString('th-TH')}</small>`:''}</article>`).join('')}</div>`:'<div class="empty-inline">ยังไม่มีคูปองในหมวดนี้</div>';}

  // v0.5.22.8 SAFE COUPON MODULE
  // UI is injected only inside existing admin/promotion modals. No home-page markup or global CSS is changed.
  let shopCouponCache=[];
  function toLocalDateTimeInput(value){if(!value)return '';const d=new Date(value);if(Number.isNaN(d.getTime()))return '';const off=d.getTimezoneOffset()*60000;return new Date(d.getTime()-off).toISOString().slice(0,16);}
  function couponDiscountLabel(c){return c?.discount_type==='percent'?`ลด ${Number(c.discount_value||0)}%${Number(c.max_discount||0)>0?` สูงสุด ${Number(c.max_discount)} บาท`:''}`:`ลด ${Number(c?.discount_value||0)} บาท`;}
  function couponChannelLabel(v){return v==='delivery'?'Delivery เท่านั้น':v==='pickup'?'รับเองเท่านั้น':'รับเอง + Delivery';}

  function ensureMissionRoundAdminUI(){
    const f=$('missionRewardForm');if(!f||$('missionRoundAdminBlock'))return;
    const block=document.createElement('div');block.id='missionRoundAdminBlock';block.className='mission-round-admin';
    block.innerHTML=`<div><small>รอบ Mission ปัจจุบัน</small><div class="mission-round-number">รอบ <b id="missionCurrentRoundNo">1</b></div><small>เริ่มนับรอบนี้: <span id="missionCurrentRoundStarted">-</span></small></div><div class="mission-round-actions"><button id="startNewMissionRoundBtn" type="button" class="danger">🔄 เปิด Mission รอบใหม่</button><small>กดเฉพาะเมื่ออยากให้ทุกคนเริ่มทำภารกิจใหม่ • ถ้าแค่ต่อเวลา ให้กด “บันทึก / ขยายเวลาเดิม” ด้านล่าง</small></div>`;
    f.insertAdjacentElement('beforebegin',block);
    $('startNewMissionRoundBtn')?.addEventListener('click',startNewMissionRound);
    const save=f.querySelector('button[type="submit"]');if(save)save.textContent='💾 บันทึก / ขยายเวลาเดิม';
  }

  function ensureMissionCouponAdminUI(){
    const f=$('missionRewardForm');if(!f||$('missionCouponAdminBlock'))return;
    const save=f.querySelector('button[type="submit"]');if(!save)return;
    const wrap=document.createElement('div');wrap.id='missionCouponAdminBlock';wrap.style.cssText='border-top:1px solid #e5e5e5;margin-top:14px;padding-top:14px';
    wrap.innerHTML=`<div style="font-weight:800;margin-bottom:8px">🎟️ คูปองเมื่อ Mission สำเร็จ (ไม่บังคับ)</div>
      <label>วัน/เวลาสิ้นสุดการรับรางวัล<input name="reward_claim_until" type="datetime-local"><small class="muted">เมื่อพ้นเวลานี้ Mission จะหายจากหน้าเว็บและจะไม่เด้ง Popup อีก</small></label>
      <label class="check"><input name="mission_coupon_active" type="checkbox"> เปิดให้รางวัล Mission เป็นคูปองด้วย</label>
      <label>ร้านที่ใช้คูปอง<select name="mission_coupon_shop_id"><option value="">เลือกร้าน</option></select></label>
      <div class="form-grid"><label>ประเภทส่วนลด<select name="mission_coupon_discount_type"><option value="fixed">ลดเป็นบาท</option><option value="percent">ลดเป็นเปอร์เซ็นต์</option></select></label><label>ส่วนลด<input name="mission_coupon_discount_value" type="number" min="0" step="0.01"></label></div>
      <div class="form-grid"><label>ยอดซื้อขั้นต่ำ<input name="mission_coupon_min_spend" type="number" min="0" step="0.01" value="0"></label><label>ลดสูงสุด (ถ้ามี)<input name="mission_coupon_max_discount" type="number" min="0" step="0.01"></label></div>
      <div class="form-grid"><label>ช่องทาง<select name="mission_coupon_channel"><option value="both">รับเอง + Delivery</option><option value="delivery">Delivery เท่านั้น</option><option value="pickup">รับเองเท่านั้น</option></select></label><label>หมดอายุ<input name="mission_coupon_ends_at" type="datetime-local"></label></div>
      <small class="muted">คูปอง Mission ใช้ได้ 1 ครั้งต่อบัญชี และหักเฉพาะค่าสินค้า ไม่ลดค่าจัดส่ง</small>`;
    save.insertAdjacentElement('beforebegin',wrap);
  }
  async function fillMissionCouponShopOptions(selected=''){
    const sel=$('missionRewardForm')?.elements?.mission_coupon_shop_id;if(!sel||!db)return;
    const {data}=await db.from('market_shops').select('id,name').eq('status','approved').order('name');
    sel.innerHTML='<option value="">เลือกร้าน</option>'+((data||[]).map(s=>`<option value="${esc(s.id)}" ${String(s.id)===String(selected)?'selected':''}>${esc(s.name)}</option>`).join(''));
  }

  function ensureShopCouponManagerUI(){
    if($('ownerCouponSection'))return;
    const list=$('ownerPromotionList');if(!list)return;
    const sec=document.createElement('section');sec.id='ownerCouponSection';sec.style.cssText='border-top:1px solid #e5e5e5;margin-top:18px;padding-top:16px';
    sec.innerHTML=`<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><h3 style="margin:0">🎟️ คูปองของร้าน</h3><small class="muted">ใช้ได้กับรับเอง / Delivery ตามที่ร้านกำหนด · ร้านเลือกได้ว่าจะใช้ครั้งเดียวหรือทุกวัน วันละ 1 ครั้ง</small></div><button type="button" class="primary" data-coupon-action="new">+ สร้างคูปอง</button></div><div id="ownerCouponList" style="margin-top:12px"></div>`;
    list.insertAdjacentElement('afterend',sec);
    ensureShopCouponEditorModal();
  }
  function ensureShopCouponEditorModal(){
    if($('shopCouponEditorModal'))return;
    const modal=document.createElement('div');modal.id='shopCouponEditorModal';modal.className='modal hidden';
    modal.innerHTML=`<div class="backdrop" data-coupon-action="close"></div><div class="modal-card small"><button class="close" type="button" data-coupon-action="close">×</button><h2 id="shopCouponEditorTitle">สร้างคูปอง</h2><form id="shopCouponForm"><input name="coupon_id" type="hidden"><input name="shop_id" type="hidden"><label>ชื่อคูปอง<input name="title" maxlength="120" required placeholder="เช่น ลด 15 บาท"></label><label>รายละเอียด<textarea name="description" rows="2" maxlength="500"></textarea></label><div class="form-grid"><label>ประเภทส่วนลด<select name="discount_type"><option value="fixed">ลดเป็นบาท</option><option value="percent">ลดเป็นเปอร์เซ็นต์</option></select></label><label>ส่วนลด<input name="discount_value" type="number" min="0.01" step="0.01" required></label></div><div class="form-grid"><label>ยอดขั้นต่ำ<input name="min_spend" type="number" min="0" step="0.01" value="0"></label><label>ลดสูงสุด (ถ้ามี)<input name="max_discount" type="number" min="0" step="0.01"></label></div><div class="form-grid"><label>ช่องทาง<select name="channel"><option value="both">รับเอง + Delivery</option><option value="delivery">Delivery เท่านั้น</option><option value="pickup">รับเองเท่านั้น</option></select></label><label>จำนวนบัญชีที่เก็บคูปองได้<input name="total_limit" type="number" min="1" step="1" placeholder="เว้นว่าง = ไม่จำกัด"></label></div><div class="form-grid"><label>เริ่มใช้<input name="starts_at" type="datetime-local"></label><label>หมดอายุ<input name="ends_at" type="datetime-local"></label></div><label>จำนวนครั้งที่แต่ละบัญชีใช้ได้<select name="usage_frequency"><option value="once">ใช้ได้ครั้งเดียวต่อบัญชี (เดิม)</option><option value="daily">ใช้ได้ทุกวัน วันละ 1 ครั้งต่อบัญชี</option></select></label><label class="check"><input name="active" type="checkbox" checked> เปิดใช้งานคูปอง</label><small class="muted">เงื่อนไขรายวันนับจากวันที่กดใช้คูปองตามเวลาไทย (00:00–23:59 น.) · ใช้กับรับเอง / Delivery ตามที่กำหนด · ลดเฉพาะค่าสินค้า</small><button type="submit" class="primary" style="margin-top:12px">💾 บันทึกคูปอง</button></form></div>`;
    document.body.appendChild(modal);
    $('shopCouponForm')?.addEventListener('submit',saveShopCoupon);
  }
  async function loadShopCoupons(shopId){
    const box=$('ownerCouponList');if(!box||!shopId||!db)return;
    box.innerHTML='<p>กำลังโหลดคูปอง...</p>';
    const {data,error}=await db.rpc('market_shop_coupon_list',{p_shop_id:shopId});
    if(error){box.innerHTML=`<p class="form-message">${esc(error.message)}</p>`;return;}
    shopCouponCache=Array.isArray(data)?data:[];
    box.innerHTML=shopCouponCache.length?shopCouponCache.map(c=>`<article class="owner-promo-item"><div><div class="owner-promo-title"><b>${esc(c.title)}</b><span class="owner-promo-state ${c.active?'active':'inactive'}">${c.active?'เปิด':'ปิด'}</span></div><p>${esc(couponDiscountLabel(c))} · ขั้นต่ำ ${Number(c.min_spend||0)} บาท · ${esc(couponChannelLabel(c.channel))} · ${c.usage_frequency==='daily'?'ทุกวัน วันละ 1 ครั้ง':'1 ครั้งต่อบัญชี'}</p><small>${c.ends_at?'หมดอายุ '+new Date(c.ends_at).toLocaleString('th-TH'):'ไม่กำหนดวันหมดอายุ'}${c.total_limit?` · เก็บแล้ว ${Number(c.claimed_count||0)}/${Number(c.total_limit)} บัญชี`:` · เก็บแล้ว ${Number(c.claimed_count||0)} บัญชี`} · ใช้สำเร็จ ${Number(c.redeemed_count||0)} ครั้ง</small></div><div class="owner-promo-actions"><button type="button" class="ghost" data-coupon-action="edit" data-coupon-id="${esc(c.id)}">แก้ไข</button><button type="button" class="danger" data-coupon-action="delete" data-coupon-id="${esc(c.id)}">ลบ</button></div></article>`).join(''):'<div class="empty-inline">ร้านนี้ยังไม่มีคูปอง</div>';
  }
  function openShopCouponEditor(couponId=''){
    ensureShopCouponEditorModal();const f=$('shopCouponForm');if(!f)return;
    const shopId=$('managePromotionShopId')?.value||'';const c=shopCouponCache.find(x=>String(x.id)===String(couponId));f.reset();f.elements.shop_id.value=shopId;f.elements.coupon_id.value=c?.id||'';f.elements.title.value=c?.title||'';f.elements.description.value=c?.description||'';f.elements.discount_type.value=c?.discount_type||'fixed';f.elements.discount_value.value=c?.discount_value??'';f.elements.min_spend.value=c?.min_spend??0;f.elements.max_discount.value=c?.max_discount??'';f.elements.channel.value=c?.channel||'both';f.elements.total_limit.value=c?.total_limit??'';f.elements.usage_frequency.value=c?.usage_frequency||'once';f.elements.starts_at.value=toLocalDateTimeInput(c?.starts_at);f.elements.ends_at.value=toLocalDateTimeInput(c?.ends_at);f.elements.active.checked=c?Boolean(c.active):true;$('shopCouponEditorTitle').textContent=c?'แก้ไขคูปอง':'สร้างคูปอง';$('shopCouponEditorModal').classList.remove('hidden');
  }
  async function saveShopCoupon(ev){
    ev.preventDefault();const f=ev.currentTarget,btn=f.querySelector('button[type="submit"]');const p={p_coupon_id:f.elements.coupon_id.value||null,p_shop_id:f.elements.shop_id.value,p_title:f.elements.title.value.trim(),p_description:f.elements.description.value.trim(),p_discount_type:f.elements.discount_type.value,p_discount_value:Number(f.elements.discount_value.value||0),p_min_spend:Number(f.elements.min_spend.value||0),p_max_discount:f.elements.max_discount.value?Number(f.elements.max_discount.value):null,p_channel:f.elements.channel.value,p_starts_at:f.elements.starts_at.value?new Date(f.elements.starts_at.value).toISOString():null,p_ends_at:f.elements.ends_at.value?new Date(f.elements.ends_at.value).toISOString():null,p_total_limit:f.elements.total_limit.value?Number(f.elements.total_limit.value):null,p_active:f.elements.active.checked,p_usage_frequency:f.elements.usage_frequency.value};
    if(!p.p_title)return alert('กรุณาระบุชื่อคูปอง');if(!Number.isFinite(p.p_discount_value)||p.p_discount_value<=0)return alert('ส่วนลดต้องมากกว่า 0');if(p.p_discount_type==='percent'&&p.p_discount_value>100)return alert('ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100%');
    if(btn){btn.disabled=true;btn.textContent='กำลังบันทึก...'}const {error}=await db.rpc('market_shop_coupon_upsert_frequency',p);if(btn){btn.disabled=false;btn.textContent='💾 บันทึกคูปอง'}if(error)return alert('บันทึกคูปองไม่สำเร็จ: '+error.message);$('shopCouponEditorModal').classList.add('hidden');await loadShopCoupons(p.p_shop_id);
  }
  async function deleteShopCoupon(id){
    const shopId=$('managePromotionShopId')?.value;if(!shopId||!id||!confirm('ยืนยันลบคูปองนี้?'))return;const {error}=await db.rpc('market_shop_coupon_delete',{p_coupon_id:id,p_shop_id:shopId});if(error)return alert('ลบคูปองไม่สำเร็จ: '+error.message);await loadShopCoupons(shopId);
  }
  document.addEventListener('click',ev=>{const claim=ev.target.closest('[data-claim-coupon]');if(claim){claimShopCoupon(claim.dataset.claimCoupon);return;}const wf=ev.target.closest('[data-wallet-filter]');if(wf){couponWalletFilter=wf.dataset.walletFilter;renderCouponWallet();return;}
    const b=ev.target.closest('[data-coupon-action]');if(!b)return;const a=b.dataset.couponAction;if(a==='new')openShopCouponEditor();else if(a==='edit')openShopCouponEditor(b.dataset.couponId);else if(a==='delete')deleteShopCoupon(b.dataset.couponId);else if(a==='close')$('shopCouponEditorModal')?.classList.add('hidden');
  });

  function isRecoveryLink(){
    const hash=new URLSearchParams(window.location.hash.replace(/^#/,''));
    const query=new URLSearchParams(window.location.search);
    return hash.get('type')==='recovery'||query.get('type')==='recovery'||query.has('code');
  }

  // Recovery callback must be handled before the slower storefront data requests.
  // Otherwise a failed/slow shop query can prevent the password form appearing.
  let passwordRecoveryInProgress=isRecoveryLink();
  async function handleRecoveryLink(){
    if(!db||!passwordRecoveryInProgress)return;
    // Do not leave an unrelated login/order dialog on top of password recovery.
    document.querySelectorAll('.modal:not(.hidden)').forEach(modal=>{
      if(modal.id!=='resetPasswordModal')closeModal(modal.id);
    });
    openModal('resetPasswordModal');
  }

  function closeVisibleModal(){
    // Install instructions are opened on TOP of the shop, but installed earlier
    // in the DOM. Back must close the topmost install screen, not the shop.
    const install=$('installAppModal');
    if(install&&!install.classList.contains('hidden')){
      closeModal('installAppModal');
      return true;
    }
    const visible=[...document.querySelectorAll('.modal:not(.hidden)')].pop();
    if(!visible)return false;
    closeModal(visible.id);
    return true;
  }

  function goHome(){
    if(isSellerDashboardMode())return window.location.assign(window.location.pathname);
    document.querySelectorAll('.modal:not(.hidden)').forEach(modal=>closeModal(modal.id));
    history.replaceState(null,'',window.location.pathname+window.location.search);
    window.scrollTo({top:0,behavior:'smooth'});
  }

  function goBack(){
    if(closeVisibleModal())return;
    if(isSellerDashboardMode())return window.location.assign(window.location.pathname);
    if(window.scrollY>160){
      window.scrollTo({top:0,behavior:'smooth'});
      return;
    }
    if(history.length>1)history.back();
    else goHome();
  }


  async function adminToggleDeliveryAccess(shopId,currentEnabled){
    if(!session||profile?.role!=='admin')return alert('เฉพาะ Admin เท่านั้น');
    const next=!currentEnabled;
    const actionText=next?'เปิดสิทธิ์ขาย/Delivery':'ปิดสิทธิ์ขาย/Delivery';
    if(!confirm(`${actionText} สำหรับร้านนี้ใช่หรือไม่?`))return;
    const note=next?'เปิดสิทธิ์โดย Admin':'ปิดสิทธิ์โดย Admin';
    const {error}=await db.rpc('market_admin_set_order_shop_access',{p_shop_id:shopId,p_enabled:next,p_note:note});
    if(error)return alert('เปลี่ยนสิทธิ์ไม่สำเร็จ: '+friendlyAuthError(error.message));
    showNotice(next?'เปิดสิทธิ์ขาย/Delivery ให้ร้านแล้ว':'ปิดสิทธิ์ขาย/Delivery ของร้านแล้ว');
    await loadDashboard();
  }

  function bindEvents(){
    document.querySelectorAll('[data-close]').forEach(x=>x.addEventListener('click',()=>closeModal(x.dataset.close)));
    document.addEventListener('click',ev=>{const closer=ev.target.closest?.('[data-close]');if(closer?.dataset?.close)closeModal(closer.dataset.close);});
    $('floatingHomeBtn')?.addEventListener('click',goHome);
    $('floatingBackBtn')?.addEventListener('click',goBack);
    $('adminCenterLoginBtn')?.addEventListener('click',()=>openModal('authModal'));
    $('adminCenterSignOutBtn')?.addEventListener('click',()=>$('signOutBtn')?.click());
    document.querySelectorAll('[data-analytics-period]').forEach(btn=>btn.addEventListener('click',()=>loadAnalyticsDashboard(btn.dataset.analyticsPeriod||'7d')));
    $('accountBtn').addEventListener('click',()=>{
      if(!session)return openModal('authModal');
      const page=new URL(window.location.href);
      page.search='?seller_dashboard=1';
      page.hash='';
      window.location.assign(page.href);
    });
    $('sellerPageBackBtn')?.addEventListener('click',()=>window.location.assign(window.location.pathname));
    $('sellerPageLoginBtn')?.addEventListener('click',()=>openModal('authModal'));
    $('headerUserName')?.addEventListener('click',()=>{if(session)openProfileNameEditor();});
    $('headerUserName')?.addEventListener('keydown',ev=>{if(session&&(ev.key==='Enter'||ev.key===' ')){ev.preventDefault();openProfileNameEditor();}});
    $('guestSignUpBtn')?.addEventListener('click',()=>{setAuthMethod('email');openModal('authModal');setTimeout(()=>document.querySelector('#authModal input[name="email"]')?.focus(),60);});
    $('addShopBtn').addEventListener('click',()=>{if(!session)return openModal('authModal');$('shopForm').reset();fillOpeningHours($('shopForm'),{});$('shopFormTitle').textContent='เพิ่มร้านของฉัน';openModal('shopModal');});
    $('searchBtn').addEventListener('click',()=>resetShopList({scroll:true}));
    $('searchInput').addEventListener('keydown',ev=>{
      if(ev.key==='Enter'){
        ev.preventDefault();
        resetShopList({scroll:true});
      }
    });
    document.querySelectorAll('[data-auth-method]').forEach(b=>b.addEventListener('click',()=>setAuthMethod(b.dataset.authMethod)));
    setAuthMethod('email');
    $('authForm').addEventListener('submit',async ev=>{
      ev.preventDefault();
      if(!db)return alert('ยังไม่ได้ตั้งค่า Supabase');
      const form=ev.currentTarget;
      if(!form.reportValidity())return;
      const fd=new FormData(form), method=String(fd.get('auth_method')||'email');
      const email=String(fd.get('email')||'').trim();
      const phone=normalizeLoginPhone(fd.get('phone'));
      const password=String(fd.get('password')||'');
      if(password.length<6)return alert('กรุณากรอกรหัสผ่านอย่างน้อย 6 ตัว');
      if(method==='email'&&!email)return alert('กรุณากรอกอีเมล');
      if(method==='phone'&&!phone)return alert('กรุณากรอกเบอร์โทร 10 หลัก เช่น 0812345678');
      const btn=form.querySelector('button[type=submit]');
      btn.disabled=true;btn.textContent='กำลังเข้าสู่ระบบ...';
      try{
        const loginEmail=method==='phone'?phoneLoginEmail(phone):email;
        const {error}=await db.auth.signInWithPassword({email:loginEmail,password});
        if(error)throw error;
        closeModal('authModal');
        await refreshAuth();
      }catch(err){alert('เข้าสู่ระบบไม่สำเร็จ: '+friendlyAuthError(err.message));}
      finally{btn.disabled=false;btn.textContent='เข้าสู่ระบบ';}
    });
    $('openTermsBtn')?.addEventListener('click',()=>{
      const terms=$('termsModal');
      if(terms)terms.dataset.returnToAuth='1';
      closeModal('authModal');
      openModal('termsModal');
    });
    $('termsModal')?.addEventListener('click',ev=>{
      const closer=ev.target.closest?.('[data-close="termsModal"]');
      if(!closer)return;
      const terms=$('termsModal');
      const shouldReturn=terms?.dataset?.returnToAuth==='1';
      if(terms)delete terms.dataset.returnToAuth;
      if(shouldReturn)setTimeout(()=>openModal('authModal'),0);
    });
    $('signUpBtn').addEventListener('click',async()=>{
      if(!db)return alert('ยังไม่ได้ตั้งค่า Supabase');
      const form=$('authForm');
      if(!form.reportValidity())return;
      const fd=new FormData(form), method=String(fd.get('auth_method')||'email');
      const email=String(fd.get('email')||'').trim();
      const phone=normalizeLoginPhone(fd.get('phone'));
      const password=String(fd.get('password')||'');
      const displayName=cleanDisplayName(fd.get('display_name'));
      if(!$('signupTermsAccepted')?.checked)return alert('กรุณาอ่านและยอมรับข้อตกลงและเงื่อนไขก่อนสมัครสมาชิก');
      if(displayName.length<2)return alert('กรุณาตั้งชื่อที่ใช้แสดงอย่างน้อย 2 ตัวอักษร');
      if(password.length<6)return alert('กรุณากรอกรหัสผ่านอย่างน้อย 6 ตัว');
      if(method==='email'&&!email)return alert('กรุณากรอกอีเมล');
      if(method==='phone'&&!phone)return alert('กรุณากรอกเบอร์โทร 10 หลัก เช่น 0812345678');
      const btn=$('signUpBtn');btn.disabled=true;btn.textContent='กำลังสมัคร...';
      try{
        const signupEmail=method==='phone'?phoneLoginEmail(phone):email;
        const options=method==='phone'
          ? {data:{signup_method:'phone_alias',phone_local:'0'+phone.slice(3),phone_e164:phone,display_name:displayName}}
          : {emailRedirectTo:window.location.origin,data:{display_name:displayName,terms_version:'1.0',terms_accepted_at:new Date().toISOString()}};
        const {data,error}=await db.auth.signUp({email:signupEmail,password,options});
        if(error)throw error;
        if(data.session){
          session=data.session;
          try{await db.rpc('market_set_my_display_name',{p_display_name:displayName});}catch(err){console.warn('initial display name save skipped',err);}
          alert(method==='phone'?'สมัครด้วยเบอร์โทรสำเร็จ และเข้าสู่ระบบแล้ว':'สมัครสมาชิกสำเร็จ และเข้าสู่ระบบแล้ว');
          closeModal('authModal'); await refreshAuth();
        }else{
          alert(method==='phone'?'สมัครไม่สำเร็จทันที: โปรดตรวจว่า Confirm email ปิดอยู่':'สมัครสมาชิกสำเร็จ กรุณาเปิดอีเมลเพื่อยืนยันบัญชี แล้วกลับมาเข้าสู่ระบบ');
        }
      }catch(err){alert('สมัครสมาชิกไม่สำเร็จ: '+friendlyAuthError(err.message));}
      finally{btn.disabled=false;btn.textContent='สมัครสมาชิก';}
    });
    $('forgotPasswordBtn').addEventListener('click',async()=>{
      if(!db)return alert('ยังไม่ได้ตั้งค่า Supabase');
      const form=$('authForm');
      if(String(form.elements.auth_method.value)==='phone'){
        return alert('บัญชีที่สมัครด้วยเบอร์โทร: กรุณาติดต่อผู้ดูแลเพื่อขอรีเซ็ตรหัสผ่าน');
      }
      const email=String(new FormData(form).get('email')||'').trim();
      if(!email)return alert('กรุณากรอกอีเมลก่อนกดลืมรหัสผ่าน');
      const btn=$('forgotPasswordBtn');
      btn.disabled=true; btn.textContent='กำลังส่งอีเมล...';
      try{
        const resetRedirect=`${window.location.origin}${window.location.pathname}`;
        const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:resetRedirect});
        if(error)throw error;
        alert('ส่งลิงก์ตั้งรหัสผ่านใหม่แล้ว กรุณาตรวจสอบอีเมล');
      }catch(err){alert('ส่งอีเมลไม่สำเร็จ: '+friendlyAuthError(err.message));}
      finally{btn.disabled=false;btn.textContent='ลืมรหัสผ่าน';}
    });
    $('resetPasswordForm').addEventListener('submit',async ev=>{
      ev.preventDefault();
      if(!db)return alert('ยังไม่ได้ตั้งค่า Supabase');
      const form=ev.currentTarget, fd=new FormData(form);
      const password=String(fd.get('new_password')||''), confirm=String(fd.get('confirm_password')||'');
      if(password.length<6)return alert('รหัสผ่านต้องมีอย่างน้อย 6 ตัว');
      if(password!==confirm)return alert('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      const btn=form.querySelector('button[type=submit]');btn.disabled=true;btn.textContent='กำลังบันทึก...';
      try{
        // Never update an unrelated signed-in user's password without a recovery link.
        if(!passwordRecoveryInProgress)throw new Error('กรุณาเปิดลิงก์ตั้งรหัสผ่านใหม่จากอีเมลอีกครั้ง');
        const {data:recoverySession,error:sessionError}=await db.auth.getSession();
        if(sessionError)throw sessionError;
        if(!recoverySession?.session)throw new Error('ลิงก์ยังไม่ยืนยันหรือหมดอายุ กรุณาขอลิงก์ใหม่ แล้วเปิดผ่าน Chrome');
        const {error}=await db.auth.updateUser({password});
        if(error)throw error;
        alert('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่');
        form.reset();closeModal('resetPasswordModal');
        history.replaceState(null,'',window.location.pathname);
        await cleanupCurrentDevicePushBeforeSignOut();
        await db.auth.signOut();session=null;profile=null;updateAccountUI();openModal('authModal');
      }catch(err){alert('เปลี่ยนรหัสผ่านไม่สำเร็จ: '+friendlyAuthError(err.message));}
      finally{btn.disabled=false;btn.textContent='บันทึกรหัสผ่านใหม่';}
    });
    // Account owner password change: verify the existing password without
    // mutating the application's shared Supabase session.
    $('changePasswordForm')?.addEventListener('submit',async ev=>{
      ev.preventDefault();
      if(!db||!session?.user?.id)return alert('กรุณาเข้าสู่ระบบก่อนเปลี่ยนรหัสผ่าน');
      const form=ev.currentTarget;
      const current=String(form.elements.current_password.value||'');
      const next=String(form.elements.new_password.value||'');
      const confirmNext=String(form.elements.confirm_password.value||'');
      if(!current||!next||!confirmNext)return alert('กรุณากรอกรหัสผ่านทั้งสามช่อง');
      if(next.length<6)return alert('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร');
      if(next!==confirmNext)return alert('ยืนยันรหัสผ่านใหม่ไม่ตรงกัน');
      if(next===current)return alert('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านปัจจุบัน');
      const userId=session.user.id;
      const loginEmail=String(session.user.email||'').trim();
      if(!loginEmail)return alert('ไม่พบข้อมูลบัญชีสำหรับยืนยันรหัสผ่าน');
      const button=form.querySelector('button[type=submit]');
      button.disabled=true;button.textContent='กำลังเปลี่ยนรหัสผ่าน...';
      try{
        const checkClient=supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{
          auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
          global:{headers:{'X-Client-Info':'ktb-password-verification'}}
        });
        const {data:verified,error:verifyError}=await checkClient.auth.signInWithPassword({
          email:loginEmail,password:current
        });
        if(verifyError||verified?.user?.id!==userId){
          throw new Error('รหัสผ่านปัจจุบันไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
        }
        const {data:live,error:sessionError}=await db.auth.getSession();
        if(sessionError||live?.session?.user?.id!==userId){
          throw new Error('เซสชันเปลี่ยนแปลง กรุณาเข้าสู่ระบบใหม่');
        }
        const {error:updateError}=await db.auth.updateUser({password:next});
        if(updateError)throw updateError;
        form.reset();
        alert('เปลี่ยนรหัสผ่านสำเร็จ กรุณาใช้รหัสผ่านใหม่ในการเข้าสู่ระบบครั้งต่อไป');
      }catch(err){
        alert('เปลี่ยนรหัสผ่านไม่สำเร็จ: '+friendlyAuthError(err?.message));
      }finally{
        button.disabled=false;button.textContent='เปลี่ยนรหัสผ่าน';
      }
    });
    $('requestAccountDeletionBtn')?.addEventListener('click',submitAccountDeletionRequest);
    $('cancelAccountDeletionBtn')?.addEventListener('click',cancelAccountDeletionRequest);
    $('signOutBtn').addEventListener('click',async()=>{
      if(!db)return;
      await cleanupCurrentDevicePushBeforeSignOut();
      const {error}=await db.auth.signOut();
      if(error)return alert('ออกจากระบบไม่สำเร็จ: '+friendlyAuthError(error.message));
      session=null;profile=null;accountDeletionRequest=null;updateAccountUI();applyAdminCenterMode();renderAccountDeletionStatus();
      if(isSellerDashboardMode()){window.location.replace(window.location.pathname);return;}
      await loadPublicShops({reset:true});
      window.scrollTo({top:0,behavior:'smooth'});
    });
    const promotionImageInput=document.querySelector('#promotionForm input[name="promotion_image"]');
    if(promotionImageInput){
      promotionImageInput.addEventListener('change',ev=>previewPromotionImage(ev.target.files?.[0]));
    }
    $('shopForm').addEventListener('submit',submitShop);
    $('promotionForm').addEventListener('submit',submitPromotion);
    $('riderJoinBtn')?.addEventListener('click',openRiderApplication);
    $('riderAcknowledgeBtn')?.addEventListener('click',acknowledgeRiderDetails);
    $('riderApplyForm')?.addEventListener('submit',submitRiderApplication);
    $('riderEditProfileBtn')?.addEventListener('click',editApprovedRiderProfile);
    $('riderAvailabilityBtn')?.addEventListener('click',toggleMainRiderAvailability);
    $('mainRiderCurrentTab')?.addEventListener('click',()=>showMainRiderPage('current'));
    $('mainRiderHistoryTab')?.addEventListener('click',()=>showMainRiderPage('history'));
    $('refreshMainRiderHistoryBtn')?.addEventListener('click',loadMainRiderHistory);
    document.querySelectorAll('[data-main-rider-history-filter]').forEach(btn=>btn.addEventListener('click',()=>{
      mainRiderHistoryFilter=btn.dataset.mainRiderHistoryFilter||'completed';
      renderMainRiderHistory();
    }));
    $('riderCloseApprovedBtn')?.addEventListener('click',()=>closeModal('riderApplyModal'));
    $('adminRiderApplicantList')?.addEventListener('click',ev=>{
      const approve=ev.target.closest('[data-rider-approve]');
      const reject=ev.target.closest('[data-rider-reject]');
      const revoke=ev.target.closest('[data-rider-revoke]');
      if(approve)decideRiderApplication(approve.dataset.riderApprove,true);
      if(reject)decideRiderApplication(reject.dataset.riderReject,false);
      if(revoke)revokeRiderApproval(revoke.dataset.riderRevoke);
    });
    $('mobileProfileDisplayNameForm')?.addEventListener('submit',async ev=>{
      ev.preventDefault();
      const form=ev.currentTarget;
      const btn=form.querySelector('button[type=submit]');
      btn.disabled=true;btn.textContent='กำลังบันทึก...';
      try{
        await saveMyDisplayName(form.elements.display_name.value);
        closeModal('profileNameModal');
      }catch(err){alert('บันทึกชื่อไม่สำเร็จ: '+(err.message||err));}
      finally{btn.disabled=false;btn.textContent='💾 บันทึกชื่อ';}
    });
    $('profileDisplayNameForm')?.addEventListener('submit',async ev=>{
      ev.preventDefault();
      const form=ev.currentTarget;
      const btn=form.querySelector('button[type=submit]');
      btn.disabled=true;btn.textContent='กำลังบันทึก...';
      try{await saveMyDisplayName(form.elements.display_name.value);}
      catch(err){alert('บันทึกชื่อไม่สำเร็จ: '+(err.message||err));}
      finally{btn.disabled=false;btn.textContent='💾 บันทึกชื่อ';}
    });
    $('reviewForm').addEventListener('submit',submitReview);
    $('openReviewBtn').addEventListener('click',()=>{closeModal('shopDetailModal');openModal('reviewModal');});
    document.addEventListener('click',ev=>{
      const reportBtn=ev.target.closest?.('[data-review-report]');
      if(reportBtn){ev.preventDefault();reportReview(reportBtn.dataset.reviewReport);return;}
      const blockBtn=ev.target.closest?.('[data-review-block]');
      if(blockBtn){ev.preventDefault();blockReviewAuthor(blockBtn.dataset.reviewBlock,blockBtn.dataset.reviewShop,blockBtn.dataset.reviewTarget||'reviewList');}
    });
    $('showAllPromotionsBtn').addEventListener('click',openAllPromotions);
    $('shopPagination')?.addEventListener('click',ev=>{
      const btn=ev.target.closest('[data-shop-page]');
      if(!btn||btn.disabled)return;
      goToShopPage(Number(btn.dataset.shopPage));
    });
    $('shopSort').addEventListener('change',ev=>{
      shopSort=ev.target.value;
      resetShopList();
    });
    $('onlyOpenBtn').addEventListener('click',ev=>{
      shopOnlyOpen=!shopOnlyOpen;
      ev.currentTarget.classList.toggle('active',shopOnlyOpen);
      ev.currentTarget.setAttribute('aria-pressed',String(shopOnlyOpen));
      resetShopList();
    });
    $('onlyPromoBtn').addEventListener('click',ev=>{
      shopOnlyPromo=!shopOnlyPromo;
      ev.currentTarget.classList.toggle('active',shopOnlyPromo);
      ev.currentTarget.setAttribute('aria-pressed',String(shopOnlyPromo));
      resetShopList();
    });
    $('nearBtn').addEventListener('click',()=>requestUserLocation({sortNearby:true}));
    $('favoritesBtn')?.addEventListener('click',openFavorites);
    $('missionRewardForm')?.addEventListener('submit',saveMissionReward);
    $('deliverySystemForm')?.addEventListener('submit',saveDeliverySystemSetting);
    $('adminRiderForm')?.addEventListener('submit',saveAdminRider);
    $('adminRiderRefreshBtn')?.addEventListener('click',loadRiderAdminPanel);
    $('adminRiderList')?.addEventListener('click',ev=>{const test=ev.target.closest('[data-rider-native-test]');if(test){ev.preventDefault();testAdminRiderNativePush(test.dataset.riderNativeTest,test);return;}const b=ev.target.closest('[data-rider-toggle]');if(b)toggleAdminRider(b.dataset.riderToggle,b.dataset.riderEnabled==='true');});
    $('missionBtn')?.addEventListener('click',openMission);
    $('missionWelcomeStartBtn')?.addEventListener('click',()=>{closeModal('missionWelcomeModal');openMission();});
    const locateMapBtn=$('locateMapBtn');
    if(locateMapBtn)locateMapBtn.addEventListener('click',()=>userLocation?showUserLocation({coords:{latitude:userLocation.lat,longitude:userLocation.lng,accuracy:userLocation.accuracy}}):requestUserLocation());
    const useCurrentShopLocationBtn=$('useCurrentShopLocationBtn');if(useCurrentShopLocationBtn)useCurrentShopLocationBtn.addEventListener('click',useCurrentLocationForShop);
    document.addEventListener('click',ev=>{
      const toggleButton=ev.target.closest('[data-password-toggle]');
      if(toggleButton){
        const input=toggleButton.closest('.password-field')?.querySelector('input');
        if(input){
          const show=input.type==='password';
          input.type=show?'text':'password';
          toggleButton.textContent=show?'🙈':'👁️';
          toggleButton.setAttribute('aria-label',show?'ซ่อนรหัสผ่าน':'แสดงรหัสผ่าน');
          toggleButton.title=show?'ซ่อนรหัสผ่าน':'แสดงรหัสผ่าน';
          input.focus({preventScroll:true});
        }
        return;
      }
      const mapFilterButton=ev.target.closest('[data-map-filter]');
      if(mapFilterButton){
        mapFilterMode=mapFilterButton.dataset.mapFilter;
        mapCategoryFilter='all';
        renderMapFilters();
        renderPins(shopIndex);
        return;
      }
      const mapCategoryButton=ev.target.closest('[data-map-category]');
      if(mapCategoryButton){
        mapFilterMode='all';
        mapCategoryFilter=mapCategoryButton.dataset.mapCategory;
        renderMapFilters();
        renderPins(shopIndex);
        return;
      }
      const clickedLink=ev.target.closest('a');
      if(clickedLink){
        const href=clickedLink.getAttribute('href')||'';
        const analyticsCard=clickedLink.closest('.card[data-id]');
        const currentDetailShopId=$('reviewShopId')?.value||null;
        const analyticsShopId=analyticsCard?.dataset.id||currentDetailShopId||null;
        const text=(clickedLink.textContent||'').toLowerCase();
        if(href.startsWith('tel:'))trackAnalytics('phone_click',analyticsShopId);
        else if(text.includes('นำทาง')||text.includes('google maps')||clickedLink.classList.contains('go'))trackAnalytics('navigate_click',analyticsShopId);
        else if(text.includes('line man')||clickedLink.classList.contains('lineman'))trackAnalytics('order_lineman_click',analyticsShopId);
        else if(text.includes('grab')||clickedLink.classList.contains('grab'))trackAnalytics('order_grab_click',analyticsShopId);
        else if(text.includes('shopee')||clickedLink.classList.contains('shopee'))trackAnalytics('order_shopee_click',analyticsShopId);
        else if(clickedLink.classList.contains('order-btn')||clickedLink.classList.contains('detail-order'))trackAnalytics('order_click',analyticsShopId);
      }
      const sharedInstallBtn=ev.target.closest('[data-install-shared-shop]');
      if(sharedInstallBtn){
        ev.preventDefault();
        // Reuse the existing Android Play Store / iPhone Home Screen help dialog.
        // Its modal is layered above the shop dialog without closing the shop.
        document.getElementById('installAppBtn')?.click();
        return;
      }
      const shareBtn=ev.target.closest('[data-share-shop]');if(shareBtn){shareShopDirectLink(shareBtn.dataset.shareShop);return;}
      const copyBtn=ev.target.closest('[data-copy-shop-link]');if(copyBtn){copyShopDirectLink(copyBtn.dataset.copyShopLink);return;}
      if(ev.target.closest('[data-browse-other-shops]')){browseOtherShops();return;}
      const action=ev.target.dataset.action;
      const explicitShopId=ev.target.dataset.shopId;
      const card=ev.target.closest('.card[data-id]');
      const shopId=explicitShopId||card?.dataset.id;
      if(!action||!shopId)return;
      if(action==='owner-cancel-pending'){updateOwnerShopVisibility(shopId,'cancel');return;}
      if(action==='owner-hide-shop'){updateOwnerShopVisibility(shopId,'hide');return;}
      if(action==='owner-show-shop'){updateOwnerShopVisibility(shopId,'show');return;}
      if(action==='favorite'){toggleFavorite(shopId);return;}
      if(action==='admin-delivery-toggle'){adminToggleDeliveryAccess(shopId,ev.target.dataset.enabled==='true');return;}
      if(action==='archive-shop'){setAdminShopArchived(shopId,true,ev.target);return;}
      if(action==='restore-shop'){setAdminShopArchived(shopId,false,ev.target);return;}
      if(action==='edit')editShop(shopId);
      if(action==='approve')setStatus(shopId,'approved');
      if(action==='reject')setStatus(shopId,'rejected');
      if(action==='feature'){
        const shop=shops.find(s=>s.id===shopId);
        setFeatured(shopId,!shop?.featured);
      }
      if(action==='promotion')openPromotionForm(shopId);
      if(action==='manage-promotions')openPromotionManager(shopId);
      if(action==='edit-promotion')editPromotion(ev.target.dataset.promotionId,shopId);
      if(action==='toggle-promotion')togglePromotion(ev.target.dataset.promotionId,shopId,ev.target.dataset.active==='true');
      if(action==='duplicate-promotion')duplicatePromotion(ev.target.dataset.promotionId,shopId);
      if(action==='delete-promotion')deletePromotion(ev.target.dataset.promotionId,shopId);
      if(action==='promo-details')openPromotionDetails(ev.target.dataset.promotionId);
      if(action==='details'){closeModal('promotionDetailModal');openShopDetails(shopId);}
      if(action==='seller-reviews'){
        closeModal('promotionDetailModal');
        openShopDetails(shopId).then(()=>setTimeout(()=>$('reviewList')?.scrollIntoView({behavior:'smooth',block:'start'}),120));
        return;
      }
      if(action==='review'){
        $('reviewShopId').value=shopId;
        $('reviewShopName').textContent=[...shops,...shopIndex].find(s=>String(s.id)===String(shopId))?.name||'ร้านค้า';
        openModal('reviewModal');
        loadShopReviews(shopId,'reviewModalList');
      }
    });
    if(db)db.auth.onAuthStateChange((event)=>{
      if(event==='PASSWORD_RECOVERY'){
        passwordRecoveryInProgress=true;
        setTimeout(()=>{void handleRecoveryLink();},0);
      }
      // Avoid refreshing the whole storefront during password recovery.
      if(!passwordRecoveryInProgress)setTimeout(refreshAuth,0);
    });
  }

  async function start(){
    renderHoursEditor();initMaps();bindEvents();
    // Show password reset immediately; do not wait for all marketplace queries.
    if(passwordRecoveryInProgress)void handleRecoveryLink();
    trackAnalytics('page_view');
    try{await loadCategories();await loadReviewStats();await loadPromotions();await loadShopIndex();await loadPublicShops({reset:true});renderShops();renderRecommended();await refreshAuth();ensureCouponWalletUI();if(!passwordRecoveryInProgress){if(isSellerDashboardMode()&&!session)openModal('authModal');if(!isSellerDashboardMode()){await handleShopDirectLink();if(!new URLSearchParams(location.search).has('shop'))showMissionWelcomeOncePerRound().catch(()=>{});}}}
    catch(err){console.error(err);showNotice('เกิดข้อผิดพลาด: '+err.message,true);}
    finally{document.documentElement.classList.remove('shop-link-pending');}
  }
  start();

  document.addEventListener('click',e=>{
    if(e.target.closest?.('#testRiderNativeAudioBtn')){
      e.preventDefault();
      if(window.MarketNativeAlert?.testRiderAlert){
        window.MarketNativeAlert.testRiderAlert();
      }else{
        armRiderAlertAudio();playRiderAlertSound();
      }
      return;
    }
    if(e.target.closest?.('#stopRiderNativeAudioBtn')){
      e.preventDefault();
      try{window.marketNativeAudioTest?.stop?.();window.MarketNativeAlert?.stopRiderAlert?.();}catch(_e){}
      stopRiderSoundRepeat?.();
      return;
    }
    const accept=e.target.closest?.('[data-rider-accept-batch]');
    if(accept){e.preventDefault();acceptRiderJob(accept.dataset.riderAcceptBatch);return;}
    const advance=e.target.closest?.('[data-rider-advance-batch]');
    if(advance){e.preventDefault();advanceRiderJob(advance.dataset.riderAdvanceBatch,advance.dataset.riderNext);return;}
    const proof=e.target.closest?.('[data-rider-proof-batch]');
    if(proof){
      e.preventDefault();
      const input=document.querySelector(`[data-rider-proof-input="${CSS.escape(String(proof.dataset.riderProofBatch))}"]`);
      input?.click();
      return;
    }
    if(e.target.closest?.('#refreshRiderJobsBtn')){e.preventDefault();loadRiderJobInbox();return;}
  });

  document.addEventListener('pointerdown',armRiderAlertAudio,{once:true,capture:true});
  document.addEventListener('keydown',armRiderAlertAudio,{once:true,capture:true});
  document.addEventListener('change',e=>{
    const input=e.target?.closest?.('[data-rider-proof-input]');
    if(!input)return;
    const file=input.files?.[0];
    if(file)submitRiderDeliveryProof(input.dataset.riderProofInput,file);
  });

  let riderPushRepairInFlight=false;
  async function refreshRiderPushStatus({repair=true}={}){
    const st=$('riderPushStatus'),btn=$('riderEnablePushBtn');
    if(!st||!btn)return;
    try{
      if(window.marketIsNativeApp?.()){
        await window.marketDisableWebPushForNativeApp?.({silent:true});
        st.textContent='✅ Android App ใช้ Native Push (FCM) สำหรับงาน Rider — ไม่ใช้ Web Push ซ้ำ';
        btn.textContent='✅ Native Push พร้อมใช้งาน';
        btn.disabled=true;
        btn.dataset.pushEnabled='true';
        btn.dataset.pushVerified='true';
        return {ok:true,reason:'native_app_uses_fcm'};
      }
      if(!('Notification' in window)||!('serviceWorker' in navigator)||!('PushManager' in window)){
        st.textContent='อุปกรณ์/เบราว์เซอร์นี้ไม่รองรับ Web Push';
        btn.style.display='none';return;
      }

      if(Notification.permission==='granted'&&typeof window.marketEnsurePushSubscription==='function'){
        if(repair&&!riderPushRepairInFlight){
          riderPushRepairInFlight=true;
          st.textContent='🔄 กำลังตรวจสอบการเชื่อมต่อ Push กับเซิร์ฟเวอร์...';
          btn.disabled=true;
        }
        let state;
        try{
          state=await window.marketEnsurePushSubscription({repair:!!repair});
        }finally{
          riderPushRepairInFlight=false;
        }

        if(state?.ok){
          st.textContent=state.repaired
            ?'✅ ซ่อมการแจ้งเตือนงาน Rider แล้ว — เครื่องนี้ลงทะเบียนกับเซิร์ฟเวอร์ใหม่เรียบร้อย'
            :'✅ การแจ้งเตือนงาน Rider พร้อมใช้งาน — ตรวจสอบกับเซิร์ฟเวอร์แล้ว';
          btn.textContent='✅ เปิดการแจ้งเตือนแล้ว';
          btn.disabled=true;
          btn.dataset.pushEnabled='true';
          btn.dataset.pushVerified='true';
          return state;
        }

        if(state?.reason==='missing_on_server'||state?.reason==='repair_failed'||state?.reason==='server_check_failed'){
          st.textContent='⚠️ การแจ้งเตือนในเครื่องยังไม่เชื่อมกับเซิร์ฟเวอร์ กดปุ่มด้านล่างเพื่อซ่อม';
          btn.textContent='🛠️ ซ่อมการแจ้งเตือนงาน Rider';
          btn.disabled=false;
          btn.dataset.pushEnabled='false';
          btn.dataset.pushVerified='false';
          return state;
        }
      }

      const sub=Notification.permission==='granted'&&window.marketGetPushSubscription
        ?await window.marketGetPushSubscription():null;
      if(sub){
        // Local subscription alone is no longer treated as proof that backend
        // can reach this device.
        st.textContent='⚠️ พบการแจ้งเตือนในเครื่อง แต่ยังไม่ได้ยืนยันกับเซิร์ฟเวอร์';
        btn.textContent='🛠️ ตรวจและซ่อมการแจ้งเตือน';
        btn.disabled=false;
        btn.dataset.pushEnabled='false';
        btn.dataset.pushVerified='false';
      }else{
        st.textContent=Notification.permission==='denied'
          ?'❌ ปิดสิทธิ์แจ้งเตือนอยู่ กรุณาเปิด Notification ในการตั้งค่าเครื่อง/เว็บไซต์'
          :'ยังไม่ได้เปิด Push Notification บนเครื่องนี้';
        btn.textContent='🔔 เปิดแจ้งเตือนงาน Rider';
        btn.disabled=false;
        btn.dataset.pushEnabled='false';
        btn.dataset.pushVerified='false';
      }
    }catch(err){
      st.textContent='ตรวจสถานะ Push ไม่สำเร็จ: '+(err?.message||err);
      btn.textContent='🛠️ ตรวจและซ่อมการแจ้งเตือน';
      btn.disabled=false;
      btn.dataset.pushVerified='false';
    }
  }

  document.addEventListener('click',async e=>{
    const b=e.target?.closest?.('#riderEnablePushBtn');
    if(!b)return;
    e.preventDefault();
    if(b.disabled)return;
    b.disabled=true;
    try{
      if(window.marketIsNativeApp?.()){await window.marketDisableWebPushForNativeApp?.({silent:true});return;}
      if(Notification.permission==='granted'&&typeof window.marketEnsurePushSubscription==='function'){
        const state=await window.marketEnsurePushSubscription({repair:true});
        if(state?.ok)return;
      }
      if(typeof window.marketEnablePush!=='function')return alert('ระบบ Push ยังโหลดไม่เสร็จ กรุณาลองอีกครั้ง');
      await window.marketEnablePush();
    }finally{
      await refreshRiderPushStatus({repair:true});
    }
  });

  document.addEventListener('click',e=>{
    if(e.target?.closest?.('#riderEditProfileBtn,#refreshRiderJobsBtn'))setTimeout(refreshRiderPushStatus,150);
  });

  // Notification click: open rider jobs directly after app becomes active.
  // V0.5.22.96 keeps a pending route independent of the address bar because
  // iOS Home Screen PWA can focus the app without preserving ?rider_jobs=1.
  let pendingRiderNotificationUrl=null;
  let riderDeepLinkOpening=false;

  function riderDeepLinkUrl(raw=null){
    try{
      const u=new URL(raw||location.href,location.href);
      return u.searchParams.get('rider_jobs')==='1'?u:null;
    }catch(_e){return null}
  }

  async function readPersistedNotificationRoute(){
    if(!('caches' in window))return null;
    try{
      const cache=await caches.open('market-notification-route-v1');
      const key=new URL('./__notification_route__',location.href).href;
      const res=await cache.match(key);
      if(!res)return null;
      const data=await res.json();
      const age=Date.now()-Number(data?.at||0);
      if(!data?.url||age<0||age>10*60*1000){
        await cache.delete(key);
        return null;
      }
      return String(data.url);
    }catch(_e){return null}
  }

  async function clearPersistedNotificationRoute(){
    if(!('caches' in window))return;
    try{
      const cache=await caches.open('market-notification-route-v1');
      await cache.delete(new URL('./__notification_route__',location.href).href);
    }catch(_e){}
  }

  async function openRiderJobsFromDeepLink(rawUrl=null){
    if(riderDeepLinkOpening)return false;
    let route=riderDeepLinkUrl(rawUrl||pendingRiderNotificationUrl||location.href);
    if(!route){
      const persisted=await readPersistedNotificationRoute();
      route=riderDeepLinkUrl(persisted);
      if(route)pendingRiderNotificationUrl=route.href;
    }
    if(!route)return false;

    // refreshAuth may still be finishing when iOS launches the PWA from a push.
    if(!session){
      try{await refreshAuth()}catch(_e){}
    }
    if(!session)return false;

    riderDeepLinkOpening=true;
    try{
      // Do not rely on stale myRiderApplication from the previous app lifecycle.
      await loadMyRiderApplication();
      if(myRiderApplication?.status!=='approved')return false;

      await openRiderApplication();
      await loadRiderJobInbox({quiet:true});

      const batchId=route.searchParams.get('rider_batch');
      if(batchId){
        setTimeout(()=>{
          const el=document.querySelector(`[data-rider-accept-batch="${CSS.escape(batchId)}"]`);
          el?.scrollIntoView?.({block:'center',behavior:'smooth'});
        },120);
      }

      pendingRiderNotificationUrl=null;
      await clearPersistedNotificationRoute();

      // Clean notification routing params without depending on them for routing.
      try{
        const u=new URL(location.href);
        u.searchParams.delete('rider_jobs');
        u.searchParams.delete('rider_batch');
        history.replaceState(null,'',u.pathname+(u.searchParams.toString()?'?'+u.searchParams:'')+u.hash);
      }catch(_e){}
      return true;
    }catch(err){
      console.warn('Open rider notification deep link failed',err);
      return false;
    }finally{
      riderDeepLinkOpening=false;
    }
  }

  window.addEventListener('focus',()=>setTimeout(()=>openRiderJobsFromDeepLink(),300));
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible')setTimeout(()=>openRiderJobsFromDeepLink(),250);
  });
  navigator.serviceWorker?.addEventListener?.('message',ev=>{
    if(ev.data?.type==='MARKET_NOTIFICATION_DEEPLINK'&&String(ev.data.url||'').includes('rider_jobs=1')){
      pendingRiderNotificationUrl=String(ev.data.url);
      setTimeout(()=>openRiderJobsFromDeepLink(pendingRiderNotificationUrl),120);
    }
  });
  setTimeout(()=>{refreshRiderPushStatus();openRiderJobsFromDeepLink();},1200);
})();

/* === PWA install experience: Main v5.7.9.14 === */
let deferredInstallPrompt = null;

function isAppStandalone(){
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isIOSDevice(){
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isSamsungInternet(){
  return /SamsungBrowser/i.test(navigator.userAgent);
}

function isAndroidDevice(){
  return /Android/i.test(navigator.userAgent);
}

function isLineOrSocialInApp(){
  return /Line\//i.test(navigator.userAgent) || /FBAN|FBAV|Instagram/i.test(navigator.userAgent);
}

function openCurrentPageInChrome(){
  if(!isAndroidDevice()) return false;
  try{
    const u=new URL(location.href);
    const scheme=u.protocol.replace(':','');
    const fallback=encodeURIComponent(u.href);
    location.href=`intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
    return true;
  }catch(err){
    console.warn('Open Chrome failed:',err);
    return false;
  }
}


function refreshInstallButton(){
  const btn = document.getElementById('installAppBtn');
  const hint = document.getElementById('installAppHint');
  if(!btn) return;
  const installed = isAppStandalone();
  btn.classList.toggle('hidden', installed);
  if(hint) hint.classList.toggle('hidden', installed);
}

function showInstallInstructions(html){
  const box = document.getElementById('installAppInstructions');
  const modal = document.getElementById('installAppModal');
  if(box) box.innerHTML = html;
  if(modal){
    modal.classList.remove('hidden');
    // Keep storefront open in the background; installation instructions always
    // appear above it and the storefront cannot intercept taps.
    document.body.classList.add('ktb-install-screen-active');
    document.body.classList.add('market-modal-open');
    document.body.style.overflow = 'hidden';
    modal.querySelector('.close')?.focus({preventScroll:true});
  }
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  refreshInstallButton();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  refreshInstallButton();
});

document.addEventListener('DOMContentLoaded', () => {
  refreshInstallButton();
  const installBtn = document.getElementById('installAppBtn');
  if(installBtn){
    installBtn.addEventListener('click', async () => {
      const androidExtra = isAndroidDevice() && isLineOrSocialInApp()
        ? `<p class="install-note">หากกดดาวน์โหลดไม่ได้จาก LINE / Facebook / Instagram ให้เปิดหน้านี้ด้วย Chrome แล้วกดดาวน์โหลดอีกครั้ง</p>
           <button type="button" class="btn" id="openChromeInstallBtn">เปิดเว็บไซต์ด้วย Chrome</button>`
        : '';

      showInstallInstructions(`
        <div class="install-choice-section">
          <h3>🤖 สำหรับ Android</h3>
          <p>แนะนำให้ใช้แอป Android เพื่อรับการแจ้งเตือนออเดอร์และงาน Rider ได้เต็มรูปแบบ</p>
          <a class="btn primary" href="https://play.google.com/store/apps/details?id=com.krathumbaen.together&amp;pcampaignid=web_share" target="_blank" rel="noopener noreferrer">▶️ ติดตั้งผ่าน Google Play</a>
          <p class="install-note">กดปุ่มด้านบนเพื่อเปิด Google Play Store แล้วเลือก <strong>ติดตั้ง</strong> หรือ <strong>อัปเดต</strong> หากมีแอปอยู่แล้ว</p>
          ${androidExtra}
        </div>

        <hr style="margin:20px 0;border:0;border-top:1px solid #e5e7eb">

        <div class="install-choice-section">
          <h3>🍎 สำหรับ iPhone / iPad</h3>
          <p>ติดตั้งแบบ Web App ไว้บนหน้าจอโฮมได้โดยไม่ต้องดาวน์โหลด APK</p>
          <ol>
            <li>เปิดเว็บไซต์นี้ด้วย <b>Safari</b></li>
            <li>กด <b>แชร์ ⬆️</b></li>
            <li>เลือก <b>เพิ่มไปยังหน้าจอโฮม</b></li>
            <li>กด <b>เพิ่ม</b></li>
          </ol>
          ${isIOSDevice() && isLineOrSocialInApp()
            ? '<p class="install-note">ขณะนี้เปิดจากแอปอื่นอยู่ ให้เลือก “เปิดใน Safari” ก่อน แล้วทำตามขั้นตอนด้านบน</p>'
            : ''}
        </div>
      `);
    });
  }

  document.addEventListener('click',(event)=>{
    const btn=event.target?.closest?.('#openChromeInstallBtn');
    if(btn){
      event.preventDefault();
      openCurrentPageInChrome();
    }
  });

  if('serviceWorker' in navigator){
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js?v=0.5.22.130-r1', {scope:'./',updateViaCache:'none'}).catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    });
  }
});
