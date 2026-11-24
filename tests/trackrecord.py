# v3.66: track record of suggestions (Insights + Plan next) and "same settings, different result" notes
from playwright.sync_api import sync_playwright
import json, datetime
res=[]; errs=[]
def ok(n,c,i=''):
    res.append(bool(c)); print(('ok  ' if c else 'FAIL'), n, '' if c else i)
NOW=datetime.datetime.now(datetime.UTC).replace(microsecond=0,tzinfo=None)
um=lambda g: 235+round(float(g)*55.56)
n=[0]
H='aeropress-hoffmann'
def brew(cid,g,ex,days=0,grade=None,temp='90',sug=None,hours=0):
    n[0]+=1
    r={'id':f'{cid}{n[0]}','coffeeId':cid,'grinderId':'e29','method':'AeroPress','recipeId':H,'grind':g,'grindUm':um(g),'dose':'11','yield':'200','temp':temp,'time':195,'extraction':ex,'rating':7,
       'createdAt':(NOW-datetime.timedelta(days=days,hours=hours)).isoformat()+'Z'}
    if grade: r['extGrade']=grade
    if sug: r['suggested']=sug
    return r
F=lambda g,f=True,src='sweet': {'src':src,'grind':g,'followed':f}
seed={'coffees':[{'id':c,'name':nm,'roaster':'R','roastDate':(NOW-datetime.timedelta(days=12)).date().isoformat(),'weight':250} for c,nm in [('a','Alpha'),('b','Bravo'),('c','Charlie')]],
 'recipes':[
   # Alpha: bracket + a conflict at 9.5 (good 2 days ago, slightly under today)
   brew('a','10','under',days=3), brew('a','9','over',days=2,hours=1), brew('a','9.5','good',days=2,sug=F('9.5')), brew('a','9.5','under',days=0,grade='slight',sug=F('9.3',src='plan')),
   brew('a','9.3','good',days=0,hours=-1,sug=F('9.3',src='plan')),
   # Bravo: own changes
   brew('b','11','under',days=1,sug=F('10.5',False)), brew('b','10','good',days=0,sug=F('10.5',False)),
   brew('c','12','under',days=1)]}
seed['recipes'].sort(key=lambda r:r['createdAt'], reverse=True)
def closeall(pg): pg.evaluate("document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id))"); pg.wait_for_timeout(300)
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices['Pixel 7'], timezone_id='Europe/London'); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/dialed/index.html'); pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(800)
    # ---- Track record numbers ----
    t=pg.evaluate("trackRecord(null)")
    ok('followed: 2 good of 3; own: 1 good of 2', (t['fol'],t['own'])==({'n':3,'good':2},{'n':2,'good':1}), t)
    ok('split by source: plans 1 of 2, sweet spot 1 of 1', (t['plan'],t['sweet'])==({'n':2,'good':1},{'n':1,'good':1}), t)
    # ---- Insights ----
    pg.evaluate("showView('tracker')"); pg.wait_for_timeout(500)
    txt=pg.inner_text('#suggest-insights')
    ok('Insights has a Suggestions section', 'SUGGESTIONS' in txt.upper() and 'Following a suggestion' in txt and '2 of 3 · 67%' in txt and '1 of 2 · 50%' in txt, txt)
    ok('with the split by source', 'Plans 1 of 2' in txt and 'Log Brew sweet spot 1 of 1' in txt, txt)
    ok('bars are sized to the rates', pg.evaluate("[...document.querySelectorAll('#suggest-insights .tr-fill')].map(e=>e.style.width)")==['67%','50%'])
    ok('it sits before All brews', pg.evaluate("(()=>{const a=document.getElementById('suggest-insights'), b=[...document.querySelectorAll('#view-tracker .divider')].find(d=>d.textContent.trim()==='All brews'); return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)>0})()"))
    pg.evaluate("state.recipes.forEach(r=>{ if(r.coffeeId!=='a') delete r.suggested; }); state.recipes.filter(r=>r.coffeeId==='a'&&r.suggested).slice(0,2).forEach(r=>delete r.suggested); save(); renderTracker()"); pg.wait_for_timeout(200)
    ok('hidden with fewer than 3 scored suggestion brews', pg.inner_text('#suggest-insights').strip()=='')
    pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(700)
    # ---- Plan next: conflict note, weights, track line ----
    last=pg.evaluate("state.recipes.filter(r=>r.coffeeId==='a').sort((x,y)=>tsOf(y)-tsOf(x))[0].id")
    pg.evaluate(f"openPlanNext('{last}')"); pg.wait_for_timeout(500)
    card=pg.inner_text('#plan-sweetspot')
    ok('card names the clash: 9.5 good 2 days ago, slightly under today', '9.5 gave different results' in card and 'slightly under today' in card and 'good on' in card and 'count for less' in card, card)
    ok('track record line for this coffee: 2 of 3', 'Track record for this coffee: following the suggestion came out good 2 of 3 times' in card, card)
    w=pg.evaluate("sweetSpot('a','AeroPress',90,'aeropress-hoffmann',195).pts.map(p=>[p.r.grind,p.w])")
    ok('the clashing 9.5 brews count half; others in full', all((wt==0.5) == (g=='9.5') for g,wt in w), w)
    closeall(pg)
    lastb=pg.evaluate("state.recipes.filter(r=>r.coffeeId==='b').sort((x,y)=>tsOf(y)-tsOf(x))[0].id")
    pg.evaluate(f"openPlanNext('{lastb}')"); pg.wait_for_timeout(500)
    card=pg.inner_text('#plan-sweetspot') if pg.locator('#plan-sweetspot').count() else ''
    ok('no clash, fewer than 2 followed: neither note shows', 'different results' not in card and 'Track record' not in card, card)
    closeall(pg)
    # ---- Scoring: same settings, different result ----
    pg.evaluate("state.selectedCoffeeId='a'; state.selectedMethod='AeroPress'; state.selectedGrinderId='e29'; state.selectedRecipeId='aeropress-hoffmann'; openRecipeModal(); document.getElementById('r-grind').value='9'; document.getElementById('r-temp').value='90'; setBrewPage('taste')"); pg.wait_for_timeout(400)
    ok('no note before a result is picked', pg.is_hidden('#r-same-check'))
    pg.click('.extraction-btn.over')
    ok('same result as last time at these settings: no note', pg.is_hidden('#r-same-check'))
    pg.click('.extraction-btn.good')
    t=pg.inner_text('#r-same-check')
    ok('different result: note names the settings and the old score', pg.is_visible('#r-same-check') and 'Same settings as' in t and '(9, 90°C, Hoffmann)' in t and 'scored over' in t, t)
    pg.evaluate("document.getElementById('r-temp').value='92'; selectExtraction('under')")
    ok('different temperature: not the same settings', pg.is_hidden('#r-same-check'))
    closeall(pg)
    # Editing the brew itself doesn't compare it with itself
    pg.evaluate(f"editBrew('{last}'); setBrewPage('taste')"); pg.wait_for_timeout(400)
    t=pg.inner_text('#r-same-check') if pg.is_visible('#r-same-check') else ''
    ok('editing: compares with other brews only (9.3 good is unique)', t=='', t)
    closeall(pg)
    # Day words
    dw=pg.evaluate("[dayWord(Date.now()), dayWord(Date.now()-864e5), dayWord(Date.now()-3*864e5).startsWith('on '), dayWord(Date.now()-20*864e5)]")
    ok('day words: today, yesterday, on <weekday>, on <date>', dw[0]=='today' and dw[1]=='yesterday' and dw[2] and dw[3].startswith('on ') and any(m in dw[3] for m in ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']), dw)
    # Dark mode
    pg.evaluate("document.body.classList.add('dark-mode'); showView('tracker')")
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
