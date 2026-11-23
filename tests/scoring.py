# v3.65: graded extraction (slightly / very), "Not sure", Sourness instead of Acidity, taste check, sweet spot in Plan next
from playwright.sync_api import sync_playwright
import json, datetime
res=[]; errs=[]
def ok(n,c,i=''):
    res.append(bool(c)); print(('ok  ' if c else 'FAIL'), n, '' if c else i)
T=datetime.date.today().isoformat()
um=lambda g: 235+round(float(g)*55.56)
def brew(i,cid,g,ex,grade=None,temp='90',unsure=False,method='AeroPress',rating=7):
    r={'id':i,'coffeeId':cid,'grinderId':'e29','method':method,'grind':g,'grindUm':um(g),'dose':'11','yield':'200','temp':temp,'time':'280','extraction':ex,'rating':rating,'createdAt':f'{T}T0{len(i)%9}:{i[-1]}0:00Z'}
    if grade: r['extGrade']=grade
    if unsure: r['extUnsure']=True
    return r
seed={'coffees':[{'id':c,'name':n,'roaster':'R','roastDate':T,'weight':250} for c,n in [('a','Alpha'),('b','Bravo'),('c','Charlie'),('d','Delta'),('e','Echo'),('f','Foxtrot')]],
 'recipes':[
   brew('a1','a','10','under'), brew('a2','a','9','over'), brew('a3','a','9.5','under','slight'),        # bracket, nearer 9.5
   brew('b1','b','10','under','very'), brew('b2','b','9','over'),                                          # bracket, nearer 9
   brew('c1','c','11','under'), brew('c2','c','10.5','under','slight'),                                    # one-sided
   brew('d1','d','8.5','over'), brew('d2','d','8.5','good',temp='87'), brew('d3','d','8.5','good',rating=9),  # last good, mixed temps
   brew('e1','e','9','good'),                                                                              # only one brew: no card
   brew('f1','f','10','under',unsure=True), brew('f2','f','9','over'),
   {'id':'old','coffeeId':'e','method':'AeroPress','dose':'11','yield':'200','taste':{'sweetness':2,'acidity':4},'extraction':'under','createdAt':T+'T05:00:00Z'}]}
seed['recipes'].sort(key=lambda r:r['createdAt'])
OPEN="[...document.querySelectorAll('.modal-overlay.open')].map(m=>m.id)"
def closeall(pg): pg.evaluate("document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id))"); pg.wait_for_timeout(350)
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices['Pixel 7']); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/dialed/index.html'); pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(800)
    st=lambda: json.loads(pg.evaluate("localStorage.getItem('dialin_v2')"))

    # ---- Scoring sheet ----
    pg.evaluate("state.selectedCoffeeId='e'; state.selectedMethod='AeroPress'; openRecipeModal(); setBrewPage('taste')"); pg.wait_for_timeout(500)
    ok('no grade or confidence rows before a result is picked', pg.is_hidden('#r-ext-grade') and pg.is_hidden('#r-ext-conf'))
    pg.click('.extraction-btn.under')
    ok('Under shows How far? and Your call', pg.is_visible('#r-ext-grade') and pg.is_visible('#r-ext-conf'))
    ok('Sure is selected by default, no grade yet', pg.evaluate("[document.querySelector('#r-ext-conf .on').dataset.c, document.querySelectorAll('#r-ext-grade .on').length]")==['sure',0])
    pg.click('#r-ext-grade [data-g=slight]')
    ok('Slightly selects, in Under\'s blue', pg.evaluate("document.querySelector('#r-ext-grade .on').dataset.g")=='slight' and pg.evaluate("document.getElementById('r-ext-grade').classList.contains('under')"))
    pg.click('#r-ext-grade [data-g=slight]')
    ok('tapping it again clears it (grade is optional)', pg.evaluate("document.querySelectorAll('#r-ext-grade .on').length")==0)
    pg.click('#r-ext-grade [data-g=very]'); pg.click('.extraction-btn.good')
    ok('Good hides How far? and clears the grade', pg.is_hidden('#r-ext-grade') and pg.evaluate("state.selectedExtGrade")=='' and pg.is_visible('#r-ext-conf'))
    ok('taste sliders: Sweetness, Sourness, Bitterness, Body; no Acidity', pg.evaluate("[...document.querySelectorAll('.taste-row input')].map(i=>i.id)")==['taste-sweetness','taste-sourness','taste-bitterness','taste-body'])
    ok('Sourness and Bitterness explain what they point to', 'sign of under' in pg.inner_text('label[for=taste-sourness]') and 'sign of over' in pg.inner_text('label[for=taste-bitterness]'))
    # Taste check
    pg.evaluate("setTasteSlider('sourness',4); setTasteSlider('bitterness',1)")
    ok('picked Good, taste says sour: warning with both choices', pg.is_visible('#r-taste-check.warn') and 'slightly under' in pg.inner_text('#r-taste-check') and pg.locator('#r-taste-check button').count()==2, pg.inner_text('#r-taste-check'))
    pg.click('#r-taste-check button:has-text("Keep Good")')
    ok('Keep Good hides the warning and keeps Good', pg.is_hidden('#r-taste-check') and pg.evaluate("state.selectedExtraction")=='good')
    pg.evaluate("setTasteSlider('sourness',5)")
    ok('changing taste brings the check back', pg.is_visible('#r-taste-check.warn') and 'very under' in pg.inner_text('#r-taste-check'), pg.inner_text('#r-taste-check'))
    pg.click('#r-taste-check button:has-text("Change to Under")')
    ok('Change to Under picks Under with the grade from taste', pg.evaluate("[state.selectedExtraction, state.selectedExtGrade]")==['under','very'])
    ok('then the check agrees', pg.is_visible('#r-taste-check') and not pg.evaluate("document.getElementById('r-taste-check').classList.contains('warn')") and 'Taste agrees' in pg.inner_text('#r-taste-check'))
    pg.evaluate("setTasteSlider('sourness',3); setTasteSlider('bitterness',3)")
    ok('mixed taste: no check shown', pg.is_hidden('#r-taste-check'))
    pg.evaluate("setTasteSlider('sourness',1); setTasteSlider('bitterness',0)")
    ok('balanced taste vs Under: offers Good', 'Change to Good' in pg.inner_text('#r-taste-check'))
    pg.evaluate("resetTaste()"); ok('no taste: no check', pg.is_hidden('#r-taste-check'))
    # Save graded + unsure
    pg.click('.extraction-btn.over'); pg.click('#r-ext-grade [data-g=slight]'); pg.click('#r-ext-conf [data-c=unsure]')
    pg.evaluate("setTasteSlider('sourness',1); setTasteSlider('bitterness',3)")
    pg.evaluate("document.getElementById('r-dose').value='11'; document.getElementById('r-grind').value='9'; saveRecipe()"); pg.wait_for_timeout(900); closeall(pg)
    new=[r for r in st()['recipes'] if r['coffeeId']=='e' and r['id'] not in ('e1','old')][0]
    ok('saves extraction, grade, Not sure and taste', (new['extraction'],new.get('extGrade'),new.get('extUnsure'),new.get('taste'))==('over','slight',True,{'sourness':1,'bitterness':3}), new)
    pg.evaluate("showView('coffees'); showCoffeeDetail('e')"); pg.wait_for_timeout(500)
    tags=pg.evaluate("[...document.querySelectorAll('#view-coffees .extraction-tag')].map(t=>t.textContent.trim().toLowerCase())")
    ok('brew card says "slightly over ?"', 'slightly over ?' in tags, tags)
    cells=pg.evaluate("[...document.querySelectorAll('#view-coffees .ts-cell')].map(t=>t.textContent)")
    ok('new brew shows Sour, old brew still shows its Acid score', '1Sour' in cells and '4Acid' in cells, cells)
    # Edit: grade and unsure come back; switching to Good drops the grade
    nid=new['id']
    pg.evaluate(f"editBrew('{nid}'); setBrewPage('taste')"); pg.wait_for_timeout(500)
    ok('editing restores Over, Slightly and Not sure', pg.evaluate("[state.selectedExtraction, document.querySelector('#r-ext-grade .on')?.dataset.g, document.querySelector('#r-ext-conf .on').dataset.c]")==['over','slight','unsure'])
    pg.click('.extraction-btn.good'); pg.click('#r-ext-conf [data-c=sure]'); pg.evaluate("saveRecipe()"); pg.wait_for_timeout(800); closeall(pg)
    e=[r for r in st()['recipes'] if r['id']==nid][0]
    ok('saved as Good, sure: grade and Not sure removed', e['extraction']=='good' and 'extGrade' not in e and 'extUnsure' not in e, e)
    # Old brew with acidity keeps it when edited
    pg.evaluate("editBrew('old'); setBrewPage('taste')"); pg.wait_for_timeout(500)
    pg.evaluate("setTasteSlider('sourness',3); saveRecipe()"); pg.wait_for_timeout(800); closeall(pg)
    o=[r for r in st()['recipes'] if r['id']=='old'][0]
    ok('old brew keeps its acidity score after editing', o['taste']=={'sweetness':2,'sourness':3,'acidity':4}, o['taste'])
    # New brew starts clean
    pg.evaluate("state.selectedCoffeeId='e'; openRecipeModal(); setBrewPage('taste')"); pg.wait_for_timeout(400)
    ok('a new brew starts with no result, no grade, Sure', pg.evaluate("[state.selectedExtraction, state.selectedExtGrade, !!state.selectedExtUnsure]")==['', '', False] and pg.is_hidden('#r-ext-conf'))
    closeall(pg)
    # Import validation
    bad=pg.evaluate("""JSON.stringify(sanitizeState({coffees:[{id:'x',name:'X'}],recipes:[{id:'q1',coffeeId:'x',extraction:'good',extGrade:'slight',extUnsure:'yes'},{id:'q2',coffeeId:'x',extraction:'under',extGrade:'<b>'},{id:'q3',coffeeId:'x',extraction:'over',extGrade:'very',extUnsure:true}]}).recipes.map(r=>[r.extGrade||null, r.extUnsure||null]))""")
    ok('import drops invalid grades and flags', json.loads(bad)==[[None,None],[None,None],['very',True]], bad)

    # ---- Sweet spot in Plan next ----
    def plan(bid):
        closeall(pg); pg.evaluate(f"openPlanNext('{bid}')"); pg.wait_for_timeout(500)
        has=pg.locator('#plan-sweetspot').count()==1
        return (pg.inner_text('#plan-sweetspot') if has else None), pg.evaluate("[planDraft.grind, planDraft.grindDir]")
    txt,(g,d)=plan('a3')
    ok('bracket: card shows, between 9 and 9.5', txt and 'between 9 and 9.5' in txt, txt)
    ok('slightly under at 9.5 vs over at 9: aims nearer 9.5 (9.3)', g==9.3 and d=='finer', (g,d))
    ok('explains it', txt and '9.5 was slightly under and 9 was over' in txt and 'nearer 9.5' in txt and 'Try 9.3' in txt, txt)
    ok('Fairly sure with a close bracket', txt and 'Fairly sure' in txt)
    ok('the plain tip is hidden while the card shows', pg.is_hidden('#plan-tip'))
    ok('dots for each brew: 2 under, 1 over', pg.evaluate("[document.querySelectorAll('#plan-sweetspot .ss-dot.u').length, document.querySelectorAll('#plan-sweetspot .ss-dot.o').length]")==[2,1])
    txt,(g,d)=plan('b2')
    ok('very under at 10 vs over at 9: aims nearer 9 (9.3), never 9 itself', g==9.3 and 'nearer 9.' in txt, (g,txt))
    txt,(g,d)=plan('f2')
    ok('Not sure brew: plain halfway, and its dot is faded', g in (9.5,9.4,9.6) and pg.locator('#plan-sweetspot .ss-dot.unsure').count()==1, (g,))
    ok('equal weights: "Halfway is 9.5"', 'Halfway' in txt or 'Try 9.5' in txt, txt)
    ok('a Not sure end of the bracket keeps it at Still learning', 'Still learning' in txt, txt)
    txt,(g,d)=plan('c2')
    ok('only unders: "every brew so far has been under", go finer', txt and 'Every brew so far has been under' in txt and d=='finer', txt)
    ok('slightly under: half a step (0.3, not 0.5)', g==10.2, g)
    ok('one-sided: Still learning', 'Still learning' in txt)
    txt,(g,d)=plan('d3')
    ok('last brew good: repeat it', txt and 'Your last brew was good at 8.5 (rated 9). Repeat it' in txt and (g,d)==(8.5,'same'), (txt,g,d))
    ok('mixed temperatures are mentioned', 'other temperatures' in txt)
    txt,_=plan('e1')
    ok('one brew only: no card, the plain tip shows', txt is None and pg.is_visible('#plan-tip'))
    # Grade sizes the step even without a card
    pg.evaluate("state.recipes.push({id:'z1',coffeeId:'b',grinderId:'e29',method:'Pourover',grind:'12',dose:'15',yield:'250',temp:'94',extraction:'under',extGrade:'very',createdAt:new Date().toISOString()}); save()")
    _,(g,d)=plan('z1')
    ok('very under with no history: a double step (1.0)', g==11 and d=='finer', (g,d))
    # Editing a plan still works with the card
    closeall(pg); pg.evaluate("openPlanNext('a3')"); pg.wait_for_timeout(400); pg.evaluate("savePlan()"); pg.wait_for_timeout(700)
    pid=pg.evaluate("state.plannedBrews[0].id"); ok('plan saved at the sweet spot aim', pg.evaluate("state.plannedBrews[0].grind")=='9.3')
    pg.evaluate(f"editPlan('{pid}')"); pg.wait_for_timeout(400)
    ok('edit plan opens with one card, at the plan value', pg.locator('#plan-sweetspot').count()==1 and pg.evaluate("planDraft.grind")==9.3)
    closeall(pg)
    # Speed with a big history
    ms=pg.evaluate("""(()=>{ const base=state.recipes.slice(); for(let i=0;i<3000;i++){ const g=8+Math.random()*4; state.recipes.push({id:'p'+i,coffeeId:['a','b','c','d'][i%4],grinderId:'e29',method:'AeroPress',grind:String(g.toFixed(1)),grindUm:Math.round(235+g*55.56),temp:String(85+i%15),extraction:['under','good','over'][i%3],createdAt:new Date(Date.now()-i*6e5).toISOString()}); }
       const t=performance.now(); for(let k=0;k<5;k++) sweetSpot('a','AeroPress',90); const ms=(performance.now()-t)/5; state.recipes=base; return ms; })()""")
    ok(f'fast with 3,000 brews ({ms:.0f}ms)', ms<150, ms)
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
