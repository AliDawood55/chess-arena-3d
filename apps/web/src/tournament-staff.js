import {apiFetch} from './api-client.js';
import {language} from './i18n.js';
const root='/staff/monthly';
const enabled=!['native-bundled','native-test','native-bridge-test'].includes(import.meta.env.MODE);
const roles={admin:['create','freeze','advance','reschedule','cancel','publish','withdraw'],arbiter:['review','appeal','resolve-withdrawal'],reviewer:['report']};
const words={
 withdraw:['Record withdrawal','تسجيل الانسحاب'],'resolve-withdrawal':['Approve group withdrawal','اعتماد انسحاب المجموعات'],roster:['Frozen roster','القائمة المعتمدة'],withdrawPending:['Withdrawal pending adjudication','انسحاب بانتظار قرار الحكم'],withdrawResolved:['Withdrawal adjudicated','تم اعتماد الانسحاب'],ruleEvidence:['Chess-rule evidence','أدلة قوانين الشطرنج'],finalPosition:['Final FEN','الوضعية النهائية (FEN)'],mateReview:['An explicit arbiter decision about legal mate possibility is required.','يلزم قرار صريح من الحكم حول إمكانية كش مات قانونية.'],
 'unresolved-mate-possibility':['Unresolved mate possibility','إمكانية كش مات غير محسومة'],'provisional-material-rule':['Provisional material rule','قاعدة القطع المؤقتة'],'bare-king':['Bare king','ملك منفرد'],'insufficient-material':['Insufficient material','قطع غير كافية'],'fifty-move':['Fifty-move rule','قاعدة الخمسين نقلة'],checkmate:['Checkmate','كش مات'],stalemate:['Stalemate','ردب'],other:['Other','أخرى'],
 graph:['Ranked player network','شبكة اللاعبين في المباريات المصنفة'],graphNote:['Experimental patterns, not a cheating verdict. Arrows show short-resignation wins with recorded rating changes, not conserved point transfers.','أنماط تجريبية وليست إثباتًا للغش. الأسهم تمثل انتصارات باستسلام مبكر مع تغيّر تقييم مسجل، وليست انتقالًا محفوظًا للنقاط.'],
 graphPartial:['Limited or incomplete sample; group indicators suppressed.','العينة محدودة أو ناقصة؛ لم تُحتسب مؤشرات المجموعات.'],graphNone:['No group pattern flagged in this sample.','لم يُرصد نمط جماعي في هذه العينة.'],graphObserved:['Observed ranked games','المباريات المصنفة المرصودة'],graphLost:['Rating lost','التقييم المفقود'],graphGained:['Rating gained','التقييم المكتسب'],graphOther:['Other player','لاعب آخر'],graphFrom:['From','من'],graphTo:['To','إلى'],graphEdges:['Observed directed links','الروابط الموجّهة المرصودة'],graphPatterns:['Group review indicators','مؤشرات مراجعة المجموعات'],graphMore:['Additional patterns omitted from display','مؤشرات إضافية غير معروضة'],graphMissing:['Games with missing rating evidence','مباريات بأدلة تقييم ناقصة'],
 'converging-rating-gains':['Rating gains from several opponents','اكتساب التقييم من عدة خصوم'],'three-player-cycle':['Three-player rating cycle','دورة تقييم بين ثلاثة لاعبين'],
 context:['Historical fair-play context','سياق اللعب النزيه التاريخي'],rankedHistory:['Ranked history','سجل المباريات المصنفة'],tournamentHistory:['Tournament history','سجل البطولات'],games:['Games','المباريات'],pair:['Same opponent','الخصم نفسه'],distinct:['Distinct opponents','عدد الخصوم المختلفين'],shortWins:['Early resignation wins','انتصارات باستسلام مبكر'],shortLosses:['Early resignation losses','خسائر باستسلام مبكر'],ratingDelta:['Rating change','تغير التقييم'],coverage:['Rating samples','عينات التقييم'],limited:['Sample capped; historical flags suppressed','العينة محدودة؛ لم تُحتسب المؤشرات التاريخية'],contextWarning:['Experimental review indicators, not cheating probabilities or verdicts. Scheduled rematches are not ranked flags.','مؤشرات تجريبية للمراجعة وليست احتمالات أو أحكام غش. المواجهات المجدولة لا تُحسب كمؤشرات للمباريات المصنفة.'],
 'multiple-signals':['Multiple indicators','مؤشرات متعددة'],'review-suggested':['Review suggested','مراجعة مقترحة'],'no-pattern-flagged':['No pattern flagged','لم يُرصد نمط'],'insufficient-sample':['Insufficient sample','عينة غير كافية'],
 ranked_pair_concentration:['Concentrated ranked opponents','تركز الخصوم في المباريات المصنفة'],ranked_one_sided_short_resignations:['Repeated one-sided early resignations','استسلام مبكر متكرر من طرف واحد'],ranked_repeated_short_resignations:['Early losses against several opponents','خسائر مبكرة أمام عدة خصوم'],ranked_rating_reversal:['Rating decline followed by recovery','انخفاض التقييم ثم تعافيه'],engine_high_agreement:['High sampled engine agreement','توافق مرتفع مع المحرك في العينة'],
 title:['Tournament administration','إدارة البطولات'],open:['Open staff dashboard','فتح لوحة الإدارة'],close:['Close','إغلاق'],notice:['Experimental workspace. Public competitions remain disabled.','مساحة تجريبية. البطولات العامة غير مفعّلة.'],
 admin:['Administrator','مدير البطولة'],arbiter:['Arbiter','حكم البطولة'],reviewer:['Fair-play reviewer','مراجع اللعب النزيه'],
 month:['Tournament month','شهر البطولة'],newMonth:['New tournament month','شهر البطولة الجديدة'],refresh:['Refresh dashboard','تحديث لوحة الإدارة'],loading:['Loading…','جارٍ التحميل…'],empty:['No tournaments','لا توجد بطولات'],failed:['Request failed. Refresh before making another decision.','تعذّر الطلب. حدّث البيانات قبل اتخاذ قرار آخر.'],rejected:['Request rejected. Check tournament state.','رُفض الطلب. تحقّق من حالة البطولة.'],saved:['Decision saved.','تم حفظ القرار.'],savedRefresh:['Decision saved; refresh the dashboard.','تم حفظ القرار؛ حدّث اللوحة.'],
 registration:['Registration','التسجيل'],scheduled:['Scheduled','مجدولة'],cancelled:['Cancelled','ملغاة'],published:['Published','منشورة'],active:['Active','جارية'],finished:['Finished','منتهية'],pending:['Pending','معلّق'],running:['Running','قيد التنفيذ'],complete:['Complete','مكتمل'],reviewed:['Reviewed','تمت المراجعة'],dismissed:['Dismissed','مرفوض'],denied:['Denied','مرفوض'],upheld:['Upheld','مقبول'],
 registered:['Registered','المسجلون'],checked:['Checked in','الحضور المؤكد'],selected:['Selected','المختارون'],withdrawn:['Withdrawn','المنسحبون'],
 create:['Create tournament','إنشاء بطولة'],freeze:['Freeze roster','اعتماد قائمة اللاعبين'],advance:['Advance bracket','تحديث التأهل'],reschedule:['Reschedule fixture','إعادة جدولة المواجهة'],cancel:['Cancel tournament','إلغاء البطولة'],publish:['Publish champion','اعتماد البطل'],review:['Review result','مراجعة النتيجة'],appeal:['Decide appeal','البت في الاعتراض'],report:['Review report','مراجعة البلاغ'],inspect:['Inspect evidence','فحص الأدلة'],audit:['Staff audit log','سجل قرارات الطاقم'],'audit-read':['Accessed audit log','اطّلع على سجل القرارات'],
 fixtures:['Tournament fixtures','مباريات البطولة'],fixture:['Fixture','المواجهة'],players:['Players','اللاعبون'],utc:['Scheduled UTC','الموعد بالتوقيت العالمي'],result:['Result / state','النتيجة / الحالة'],reports:['Reports','البلاغات'],appeals:['Appeals','الاعتراضات'],actions:['Actions','الإجراءات'],previous:['Previous page','الصفحة السابقة'],next:['Next page','الصفحة التالية'],page:['Page','الصفحة'],first:['First round','الجولة الأولى'],
 private:['Private fixture evidence','أدلة المواجهة الخاصة'],warning:['Evidence is not a cheating verdict. Human review is required.','الأدلة ليست حكمًا بالغش. تلزم مراجعة بشرية.'],moves:['Move record','سجل النقلات'],truncated:['Move record truncated','سجل النقلات مختصر'],recorded:['Recorded result','النتيجة المسجلة'],final:['Reviewed result','النتيجة المعتمدة'],engine:['Engine evidence','أدلة المحرك'],none:['None','لا يوجد'],white:['White','الأبيض'],black:['Black','الأسود'],samples:['Sampled positions','الوضعيات المفحوصة'],matches:['Top-move matches','مطابقة أفضل نقلة'],loss:['Mean centipawn loss','متوسط خسارة أجزاء البيدق'],interval:['Median server move interval (ms)','وسيط الفاصل الزمني على السيرفر (مللي ثانية)'],timing:['Server intervals are not human thinking times.','الفواصل الزمنية على السيرفر لا تمثل وقت التفكير البشري.'],positions:['Position samples','عينات الوضعيات'],independent:['Independent authenticated arbiter required.','يلزم حكم مستقل موثّق الهوية.'],gate:['Resolve pending reports and engine evidence first.','راجع البلاغات المعلقة وأدلة المحرك أولًا.'],
 engine_assistance:['Engine assistance','مساعدة المحرك'],rating_manipulation:['Rating manipulation','التلاعب بالتقييم'],other_fair_play:['Other fair-play concern','مخالفة أخرى للعب النزيه'],
 decision:['Decision','القرار'],reason:['Decision justification (12–500 characters)','سبب القرار (12–500 حرفًا)'],confirm:['I confirm this specific action and its consequences.','أؤكد هذا الإجراء المحدد وتبعاته.'],submit:['Confirm decision','تأكيد القرار'],discard:['Discard decision','إلغاء القرار'],newTime:['New date and time (UTC)','التاريخ والوقت الجديدان (UTC)'],invalid:['Invalid decision details.','تفاصيل القرار غير صالحة.'],
 accept:['Accept recorded result','اعتماد النتيجة المسجلة'],'1-0':['White wins','فوز الأبيض'],'0-1':['Black wins','فوز الأسود'],'1/2-1/2':['Draw','تعادل'],'0-0':['Double forfeit','خسارة الطرفين'],deny:['Deny appeal','رفض الاعتراض'],dismiss:['Dismiss report','رفض البلاغ'],mark:['Mark report reviewed','اعتماد مراجعة البلاغ'],actor:['Actor','المسؤول']
};
const t=k=>Object.hasOwn(words,k)?words[k][language==='ar'?1:0]:String(k??'—');
const val=v=>v===null||v===undefined?'—':String(v);
const validMonth=v=>typeof v==='string'&&/^(?:202[6-9]|20[3-9]\d)-(0[1-9]|1[0-2])$/.test(v);
const validFixture=v=>typeof v==='string'&&/^(?:G(?:[1-9]|10)-R[1-9]-B[1-5]|K[1-4]-[1-8]-G(?:[1-9][0-9]{0,2}|1000)|T(?:group-(?:[1-9]|10)-(?:first|second)|best-runners-up)-G[1-9][0-9]{0,2})$/.test(v);
const results=['1-0','0-1','1/2-1/2','0-0'];
const date=v=>v&&Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat(language==='ar'?'ar':'en',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(v))+' UTC':'—';
function node(tag,text='',className=''){const e=document.createElement(tag);e.textContent=val(text);if(className)e.className=className;return e;}
function button(key,fn,id){const b=node('button',t(key),'subtle');b.type='button';b.onclick=fn;if(id)b.id=id;return b;}
function label(key,input){const e=node('label');e.append(node('span',t(key)),input);return e;}
function section(title){const e=node('section','','staff-section');e.append(node('h3',title));return e;}
async function request(path,body){
 const r=await apiFetch(root+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok){const error=Error('Staff request failed');error.status=r.status;throw error;}return r.json();
}
export function setupTournamentStaff({canShow}){
 if(!enabled)return {setAccount(){}};
 const entry=node('section','','lobby-panel staff-entry');entry.id='staff-entry';entry.hidden=true;
 const open=button('open',()=>{if(!entry.hidden&&canShow()&&!dialog.open){dialog.showModal();void refresh();}},'staff-open');
 const heading=node('strong',t('title'));entry.append(heading,open);document.getElementById('dashboard').prepend(entry);
 const dialog=node('dialog');dialog.id='staff-dialog';dialog.setAttribute('aria-labelledby','staff-title');document.body.append(dialog);
 let account=null,role=null,actions=[],months=[],month=null,offset=0,view=null,evidence=null,history=null,pending=null,busy=false,epoch=0,message='',draft={};
 const allowed=a=>actions.includes(a)&&roles[role]?.includes(a);
 function reset(){role=null;actions=[];months=[];month=null;offset=0;view=null;evidence=null;history=null;pending=null;draft={};busy=false;message='';dialog.replaceChildren();}
 function revoke(){epoch++;entry.hidden=true;reset();if(dialog.open)dialog.close();}
 function meta(data){if(!data||!Object.hasOwn(roles,data.role)||!Array.isArray(data.actions)||!Array.isArray(data.months))throw Error('Invalid staff response');role=data.role;actions=data.actions.filter(a=>roles[role].includes(a));months=data.months.filter(m=>validMonth(m.month));}
 function clearDetail(){evidence=null;history=null;pending=null;draft={};}
 function start(action,fixture=null,target=null,choices=null,selectedMonth=month){
  if(busy||!allowed(action)||!validMonth(selectedMonth))return;
  pending={action,fixture,target,choices,month:selectedMonth};draft={choice:choices?.[0],reason:'',confirm:false,time:''};paint();dialog.querySelector('#staff-reason')?.focus();
 }
 function actButton(action,fn){const b=button(action,fn);b.dataset.staffAction=action;b.disabled=busy;return b;}
 function paint(){
  heading.textContent=t('title');open.textContent=t('open');if(!dialog.open)return;
  dialog.replaceChildren();const header=node('header','','staff-header'),title=node('h2',t('title'));title.id='staff-title';
  const close=button('close',()=>dialog.close());header.append(title,close);dialog.append(header,node('p',t('notice'),'staff-note'));
  const status=node('p',message?t(message):'');status.id='staff-status';status.setAttribute('role','status');dialog.append(status);
  if(!role)return;
  dialog.append(node('p',t(role)));
  const toolbar=node('div','','staff-actions'),select=node('select');select.id='staff-month';
  for(const m of months){const o=node('option',m.month+' · '+t(m.state));o.value=m.month;select.append(o);}if(month)select.value=month;select.disabled=busy||!months.length;
  select.onchange=()=>{month=select.value;void run(async current=>{await read(current,0);});};
  const refreshButton=button('refresh',()=>void refresh(),'staff-refresh');refreshButton.disabled=busy;toolbar.append(label('month',select),refreshButton);dialog.append(toolbar);
  if(allowed('create')){const row=node('div','','staff-actions'),input=node('input');input.type='month';input.id='staff-new-month';input.value=draft.newMonth||'';input.oninput=()=>draft.newMonth=input.value;const create=actButton('create',()=>{if(validMonth(input.value))start('create',null,null,null,input.value);else{message='invalid';paint();}});row.append(label('newMonth',input),create);dialog.append(row);}
  if(view){
   const event=view.event,info=section(month+' · '+t(event.published?'published':event.state));info.append(node('p',t('first')+': '+date(event.first_round_at)));
   const counts=node('div','','staff-counts');for(const [key,value] of [['registered',view.counts.registered],['checked',view.counts.checked_in],['selected',view.counts.selected],['withdrawn',view.counts.withdrawn]]){const card=node('div');card.append(node('strong',value),node('span',t(key)));counts.append(card);}info.append(counts);
   const bar=node('div','','staff-actions');for(const a of ['freeze','advance','cancel','publish'])if(allowed(a)&&!event.published&&event.state!=='cancelled'&&(a!=='freeze'||event.state==='registration')&&(!['advance','publish'].includes(a)||event.state==='scheduled'))bar.append(actButton(a,()=>start(a)));
   if(role==='admin')bar.append(actButton('audit',()=>void run(async current=>{clearDetail();const data=await request('/'+month+'/audit');if(current()){if(data.role!==role){revoke();return;}history=data;}})));info.append(bar);dialog.append(info);
   if(event.rules_version==='royal-monthly-v2'&&Array.isArray(view.roster)&&view.roster.length){
    const pane=section(t('roster')),list=node('div','','staff-table-scroll');
    for(const player of view.roster){
     const item=node('div','','staff-evidence-item');item.append(node('strong',player.name+' · '+player.group_number));
     if(player.withdrawn_at)item.append(node('p',t(player.withdrawal_resolved_at?'withdrawResolved':'withdrawPending')));
     if(event.state==='scheduled'&&!event.published){
      if(allowed('withdraw')&&!player.withdrawn_at)item.append(actButton('withdraw',()=>start('withdraw',null,player.id)));
      if(allowed('resolve-withdrawal')&&player.withdrawn_at&&!player.withdrawal_resolved_at)item.append(actButton('resolve-withdrawal',()=>start('resolve-withdrawal',null,player.id)));
     }list.append(item);
    }pane.append(list);dialog.append(pane);
   }
   const pane=section(t('fixtures')+' · '+t('page')+' '+(offset/100+1)),scroll=node('div','','staff-table-scroll'),table=node('table','','staff-table'),head=node('thead'),hr=node('tr');
   for(const k of ['fixture','players','utc','result','reports','appeals','actions']){const th=node('th',t(k));th.scope='col';hr.append(th);}head.append(hr);table.append(head);const body=node('tbody');body.id='staff-fixtures';
   for(const f of view.fixtures){const row=node('tr');for(const v of [f.fixture_id,f.white+' / '+f.black,date(f.scheduled_at)+' · '+f.time_control,(f.reviewed_result||f.game_result||'—')+' · '+t(f.reviewed_at?'reviewed':f.game_state),f.reports,f.appeals])row.append(node('td',v));const controls=node('td');
    if(validFixture(f.fixture_id)){if(role==='arbiter'||role==='reviewer')controls.append(actButton('inspect',()=>void run(async current=>{clearDetail();const data=await request('/'+month+'/fixtures/'+f.fixture_id);if(current()){if(data.role!==role){revoke();return;}evidence=data;}})));
    if(allowed('reschedule')&&event.state==='scheduled'&&!event.published&&!f.game_state&&!f.reviewed_at)controls.append(actButton('reschedule',()=>start('reschedule',f.fixture_id)));}row.append(controls);body.append(row);}
   table.append(body);scroll.append(table);pane.append(scroll);const pages=node('div','','staff-actions');
   const prev=button('previous',()=>void run(current=>read(current,offset-100))),next=button('next',()=>void run(current=>read(current,view.nextOffset)));prev.disabled=busy||offset===0;next.disabled=busy||!Number.isInteger(view.nextOffset);pages.append(prev,next);pane.append(pages);dialog.append(pane);
  }
  if(evidence){
   const {fixture:f,game,moves,engine,reports,appeals}=evidence,id=f.fixture_id,pane=section(t('private')+' · '+id);pane.id='staff-evidence';pane.append(node('p',t('warning'),'staff-note'),node('p',t('recorded')+': '+val(game?.result)),node('p',t('final')+': '+val(f.reviewed_result)));
   if(game?.current_fen)pane.append(node('p',t('finalPosition')+': '+game.current_fen));
   if(evidence.rules){pane.append(node('p',t('ruleEvidence')+': '+t(evidence.rules.basis)));if(evidence.rules.requiresExplicitReview)pane.append(node('p',t('mateReview'),'staff-note'));}
   pane.append(node('h3',t('moves')),node('p',moves.map(m=>m.ply+'. '+m.san).join(' ')||t('none'),'staff-moves'));if(evidence.movesTruncated)pane.append(node('p',t('truncated')));
   pane.append(node('h3',t('engine')),node('p',engine?t(engine.state):t('none')));
   for(const color of ['w','b']){const player=engine?.evidence?.players?.[color];if(!player)continue;const details=node('details');details.append(node('summary',t(color==='w'?'white':'black')));for(const [key,value] of [['samples',player.samples],['matches',player.topMoveMatches],['loss',player.meanCentipawnLoss],['interval',player.medianServerMoveIntervalMs]])details.append(node('p',t(key)+': '+val(value)));const ul=node('ul');for(const pos of (player.positions||[]).slice(0,12))ul.append(node('li',pos.ply+' · '+val(pos.played)+' / '+val(pos.best)+' · '+val(pos.cpLoss)));details.append(ul);pane.append(details);}
   if(evidence.context){
    const context=evidence.context;pane.append(node('h3',t('context')),node('p',t('contextWarning'),'staff-note'),node('p',date(context.asOf)+' · '+context.windowDays+' days'));
    for(const color of ['white','black']){
     const side=context[color];if(!side)continue;
     const box=node('section','','staff-evidence-item');box.append(node('h3',t(color)+' · '+t(side.priority)));
     for(const signal of side.signals||[])box.append(node('p',t(signal)));
     for(const [key,data] of [['rankedHistory',side.ranked],['tournamentHistory',side.tournament]]){
      const details=node('details');details.append(node('summary',t(key)));
      for(const [label,value] of [['games',data.total.games],['pair',data.against.games],['distinct',data.distinctOpponents],['shortWins',data.total.shortWins],['shortLosses',data.total.shortLosses],['ratingDelta',data.total.ratingDelta],['coverage',data.total.ratingSamples]])details.append(node('p',t(label)+': '+val(value)));
      if(data.truncated)details.append(node('p',t('limited')));box.append(details);
     }pane.append(box);
    }
   }
   const graph=evidence.context?.graph;
   if(graph){
    const box=section(t('graph'));box.id='staff-graph';box.append(node('p',t('graphNote'),'staff-note'),node('p',t('graphObserved')+': '+val(graph.observedRankedGames)));
    const alias=id=>id==='white'||id==='black'?t(id):t('graphOther')+' '+String(id).slice(1);
    if(graph.partial)box.append(node('p',t('graphPartial'),'staff-note'),node('p',t('graphMissing')+': '+val(graph.missingRatingGames)));
    else if(!graph.patterns.length)box.append(node('p',t('graphNone')));
    if(graph.patterns.length){box.append(node('h4',t('graphPatterns')));for(const pattern of graph.patterns){const detail=node('div','','staff-evidence-item');detail.append(node('strong',t(pattern.kind)),node('p',pattern.players.map(alias).join(' · ')),node('p',t('games')+': '+pattern.games));box.append(detail);}
     if(graph.patternCount>graph.patterns.length)box.append(node('p',t('graphMore')+': '+(graph.patternCount-graph.patterns.length)));
    }
    if(graph.edges.length){
     const details=node('details');details.append(node('summary',t('graphEdges')+' ('+graph.edges.length+')'));
     const scroll=node('div','','staff-table-scroll'),table=node('table','','staff-table'),head=node('thead'),row=node('tr');
     for(const key of ['graphFrom','graphTo','games','graphLost','graphGained']){const th=node('th',t(key));th.scope='col';row.append(th);}head.append(row);table.append(head);const body=node('tbody');
     for(const edge of graph.edges){const tr=node('tr');for(const value of [alias(edge.from),alias(edge.to),edge.games,edge.ratingLost,edge.ratingGained])tr.append(node('td',value));body.append(tr);}table.append(body);scroll.append(table);details.append(scroll);box.append(details);
    }pane.append(box);
   }
   pane.append(node('p',t('timing')),node('h3',t('reports')));
   if(!reports.length)pane.append(node('p',t('none')));
   for(const r of reports){const box=node('div','','staff-evidence-item');box.append(node('p',t(r.reason)+' · '+t(r.status)+' · '+t(r.subject_color)));if(r.status==='pending'&&allowed('report'))box.append(actButton('report',()=>start('report',id,r.id,['dismiss','review'])));pane.append(box);}
   if(role==='arbiter'){pane.append(node('h3',t('appeals')));if(!appeals.length)pane.append(node('p',t('none')));
    for(const a of appeals){const box=node('div','','staff-evidence-item');box.append(node('p',t(a.appellant_color)+' · '+t(a.decision)),node('p',a.reason));if(a.decision==='pending'){if(evidence.canDecideAppeal&&allowed('appeal'))box.append(actButton('appeal',()=>start('appeal',id,a.appellant_id,['deny',...results.filter(x=>game||x!=='1/2-1/2')])));else box.append(node('p',t('independent')));}pane.append(box);}
    if(!f.reviewed_at&&allowed('review')&&(!game||game.state==='finished')){if(reports.some(r=>r.status==='pending')||moves.length>=12&&engine?.state!=='complete')pane.append(node('p',t('gate')));else pane.append(actButton('review',()=>start('review',id,null,game?(evidence.rules?.requiresExplicitReview?results:['accept',...results]):results.filter(x=>x!=='1/2-1/2'))));}
   }dialog.append(pane);
  }
  if(history){const pane=section(t('audit'));pane.id='staff-audit';for(const r of history.records){const box=node('div','','staff-evidence-item');box.append(node('strong',t(r.action)+' · '+date(r.created_at)),node('p',t('actor')+': '+val(r.actor_id)),node('p',[r.fixture_id,r.target_id].filter(Boolean).join(' · ')),node('p',r.justification));pane.append(box);}dialog.append(pane);}
  if(pending){
   const form=node('form','','staff-section staff-form');form.id='staff-decision';form.append(node('h3',t(pending.action)),node('p',[pending.month,pending.fixture,pending.target].filter(Boolean).join(' · ')));
   if(pending.choices){const select=node('select');select.id='staff-choice';for(const v of pending.choices){const o=node('option',t(pending.action==='report'&&v==='review'?'mark':v));o.value=v;select.append(o);}select.value=draft.choice;select.onchange=()=>draft.choice=select.value;form.append(label('decision',select));}
   if(pending.action==='reschedule'){const input=node('input');input.type='datetime-local';input.id='staff-time';input.required=true;input.value=draft.time;input.oninput=()=>draft.time=input.value;form.append(label('newTime',input));}
   const reason=node('textarea');reason.id='staff-reason';reason.required=true;reason.minLength=12;reason.maxLength=500;reason.rows=3;reason.value=draft.reason;reason.oninput=()=>draft.reason=reason.value;form.append(label('reason',reason));
   const confirm=node('input');confirm.id='staff-confirm';confirm.type='checkbox';confirm.required=true;confirm.checked=draft.confirm;confirm.onchange=()=>draft.confirm=confirm.checked;const check=label('confirm',confirm);check.className='staff-confirm';form.append(check);
   const controls=node('div','','staff-actions'),submit=node('button',t('submit'));submit.id='staff-submit';submit.type='submit';submit.disabled=busy;const discard=button('discard',()=>{pending=null;draft={};paint();});discard.disabled=busy;controls.append(submit,discard);form.append(controls);form.onsubmit=e=>{e.preventDefault();void submitDecision();};dialog.append(form);
  }
 }
 async function run(work,write=false){
  if(!dialog.open||busy)return;const captured=epoch,current=()=>captured===epoch&&dialog.open;
  busy=true;message='loading';paint();
  try{await work(current);if(current()&&message==='loading')message='';}
  catch(error){if(!current())return;if([401,403,404].includes(error?.status)){revoke();return;}clearDetail();if(write)view=null;message=[400,409].includes(error?.status)?'rejected':'failed';}
  finally{if(current()){busy=false;paint();}}
 }
 async function read(current,nextOffset){
  clearDetail();view=null;offset=nextOffset;if(!month){message='empty';return;}
  const data=await request('/'+month+'?offset='+offset);if(!current())return;if(data.role!==role){revoke();return;}view=data;
 }
 async function refresh(){return run(async current=>{const data=await request('');if(!current())return;if(role&&data.role!==role){revoke();return;}meta(data);if(!months.some(m=>m.month===month))month=months[0]?.month??null;await read(current,0);});}
 async function submitDecision(){
  if(busy||!pending||!allowed(pending.action)||!draft.confirm)return;const selected=pending,reason=draft.reason.trim(),body={action:selected.action,reason};
  if(reason.length<12||reason.length>500||/[\u0000-\u001f\u007f]/.test(reason)){message='invalid';paint();return;}
  if(selected.fixture)body.fixtureId=selected.fixture;
  if(selected.choices){if(!selected.choices.includes(draft.choice))return;body.decision=draft.choice;}
  if(selected.action==='withdraw'||selected.action==='resolve-withdrawal')body.playerId=selected.target;
  if(selected.action==='appeal')body.appellantId=selected.target;if(selected.action==='report')body.reportId=selected.target;
  if(selected.action==='reschedule'){const d=new Date(draft.time+'Z');if(!draft.time||!Number.isFinite(d.getTime()))return;body.scheduledAt=d.toISOString();}
  return run(async current=>{await request('/'+selected.month+'/actions',body);if(!current())return;clearDetail();view=null;message='saved';try{const data=await request('');if(!current())return;if(data.role!==role){revoke();return;}meta(data);month=selected.month;await read(current,0);if(current())message='saved';}catch(e){if(current()){if([401,403,404].includes(e?.status))revoke();else message='savedRefresh';}}},true);
 }
 dialog.addEventListener('close',()=>{if(!dialog.open){epoch++;reset();}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)dialog.close();});
 window.addEventListener('arena:language',paint);
 return {setAccount(next){const id=next?.signedIn&&next.emailVerified?next.id:null;if(id===account)return;revoke();account=id;if(!id)return;const captured=epoch;void request('').then(data=>{if(captured!==epoch||account!==id)return;meta(data);entry.hidden=false;paint();}).catch(()=>{if(captured===epoch)entry.hidden=true;});}};
}
