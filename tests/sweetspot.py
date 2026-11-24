# v3.65: a sweet spot for each recipe, contact time lets recipes share what they've learned, and the sweet spot in Log Brew
from playwright.sync_api import sync_playwright
import json, datetime, math
res=[]; errs=[]
def ok(n,c,i=''):
    res.append(bool(c)); print(('ok  ' if c else 'FAIL'), n, '' if c else i)
T=datetime.date.today().isoformat()
um=lambda g: 235+round(float(g)*55.56)
n=[0]
def brew(cid,g,ex,rec,time,grade=None,temp='90',rating=7,grinder='e29'):
    n[0]+=1
    r={'id':f'{cid}{n[0]}','coffeeId':cid,'grinderId':grinder,'method':'AeroPress','recipeId':rec,'grind':g,'grindUm':(um(g) if grinder=='e29' else round(100+float(g)*2.5)),'dose':'11','yield':'200','temp':temp,'time':time,'extraction':ex,'rating':rating,
       'createdAt':(datetime.datetime(2026,11,20)+datetime.timedelta(hours=n[0])).isoformat()+'Z'}
    if grade: r['extGrade']=grade
    return r
H,C='aeropress-hoffmann','custom-22'
seed={'coffees':[{'id':c,'name':nm,'roaster':'R','roastDate':T,'weight':250} for c,nm in [('h','Hotel'),('j','Juliet'),('k','Kilo'),('n','November')]],
 'recipes':[
   # Hotel: Hoffmann (≈3:15) bracketed at 9 / 9.5; the 2:2 recipe (≈4:45) once, under at 10
   brew('h','10','under',H,195), brew('h','9','over',H,195), brew('h','9.5','under',H,195,'slight'), brew('h','10','under',C,300),
   # Juliet: last brew good
   brew('j','9','over',H,195), brew('j','9.5','good',H,195,rating=8),
   # Kilo: brewed on another grinder
   brew('k','260','under',H,195,grinder='e13'), brew('k','250','over',H,195,grinder='e13')]}
seed['customRecipes']=[{'id':C,'name':'2:2 AeroPress','author':'Me','method':'AeroPress','dose':11,'water':200,'temp':100,'ratio':'1:18','steps':['Add 11g coffee.','0:00 — Pour 200g.','0:10 — Insert plunger to seal.','4:00 — Press slowly over 30 seconds.'],'custom':True}]
seed['recipes'].sort(key=lambda r:r['createdAt'], reverse=True)
def closeall(pg): pg.evaluate("document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id))"); pg.wait_for_timeout(350)
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices['Pixel 7']); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/dialed/index.html'); pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(800)
    last=lambda cid,rec: pg.evaluate(f"state.recipes.filter(r=>r.coffeeId==='{cid}'&&r.recipeId==='{rec}').sort((a,b)=>tsOf(b)-tsOf(a))[0].id")

    # Own recipe with 2+ brews: its own sweet spot only
    ss=pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,'{H}',195); return {{n:s.pts.length, pooled:s.pooled, recs:[...new Set(s.pts.map(p=>p.r.recipeId))]}}}})()")
    ok('Hoffmann has its own sweet spot from its 3 brews', ss=={'n':3,'pooled':False,'recs':[H]}, ss)
    pg.evaluate(f"openPlanNext('{last('h',H)}')"); pg.wait_for_timeout(500)
    t=pg.inner_text('#plan-sweetspot')
    ok('card names the recipe', 'HOFFMANN' in t.upper() and 'ULTIMATE' in t.upper(), t[:80])
    ok('and aims between 9 and 9.5 (9.3)', pg.evaluate("planDraft.grind")==9.3 and 'Includes your other' not in t)
    closeall(pg)
    # A recipe with one brew: pooled with the others, allowing for contact time
    ss=pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,'{C}',285); return {{n:s.pts.length, pooled:s.pooled, xs:s.pts.map(p=>[p.r.recipeId,Math.round(p.x-p.um)])}}}})()")
    ok('planned contact time comes from the recipe\'s press step, not the timer: Hoffmann 2:30, 2:2 4:00', pg.evaluate(f"[plannedContactSecs('AeroPress','{H}'), plannedContactSecs('AeroPress','{C}')]")==[150,240])
    ok('"Insert plunger" is not mistaken for the press', pg.evaluate("plannedContactSecs('AeroPress','aeropress-hoffmann')")==150)
    ok('pour-overs use your typical brew length (one figure per recipe)', pg.evaluate("plannedContactSecs('Pourover', null)")==None)
    adj=round(-50*math.log2(150/240))
    ok('2:2 with one brew pools all 4 brews', ss['n']==4 and ss['pooled'], ss)
    ok(f'Hoffmann brews count as {adj}µm coarser (shorter contact), its own brew unchanged', all(d==adj for r,d in ss['xs'] if r==H) and all(d==0 for r,d in ss['xs'] if r==C), ss['xs'])
    pg.evaluate(f"openPlanNext('{last('h',C)}')"); pg.wait_for_timeout(500)
    t=pg.inner_text('#plan-sweetspot')
    ok('pooled card says it includes your other recipes, allowing for contact time', 'Includes your other AeroPress recipes, allowing for their contact time, ratio and temperature' in t, t)
    ok('pooled card is titled by method, not one recipe', 'HOTEL, AEROPRESS' in t.upper(), t[:60])
    closeall(pg)
    # Contact time matters: a longer recipe needs a coarser grind for the same result
    a=pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,'{C}',285), g=GRINDERS.find(x=>x.id==='e29'); return umToSettingRaw(g,s.aim)}})()")
    b2=pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,null,195); return s}})()")
    ok('longer contact time moves the pooled aim coarser than Hoffmann\'s 9.33', a>9.33, a)
    ok('recipe typical time comes from your own brews', pg.evaluate(f"recipeTypicalSecs('AeroPress','{C}')")==300 and pg.evaluate(f"recipeTypicalSecs('AeroPress','{H}')")==195)
    ok('timer readings within a recipe never shift a brew', pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,'{H}',999); return s.pts.every(p=>p.x===p.um)}})()"))
    ok('with fewer than 4 recipe comparisons, contact time uses the 50µm starting figure', pg.evaluate("contactK()")=={'k':50,'n':0,'learned':False}, pg.evaluate("contactK()"))

    # ---- Log Brew line ----
    def logbrew(cid, rec, grinder='e29'):
        closeall(pg)
        pg.evaluate(f"state.selectedCoffeeId='{cid}'; state.selectedMethod='AeroPress'; state.selectedGrinderId='{grinder}'; state.selectedRecipeId='{rec}'; openRecipeModal(); setBrewPage('setup')"); pg.wait_for_timeout(600)
        return pg.inner_text('#brew-suggestion').strip()
    t=logbrew('h',H)
    ok('Log Brew shows the sweet spot for a coffee you\'ve brewed', 'SWEET SPOT' in t.upper() and '9.3' in t and 'between 9 and 9.5' in t, t)
    ok('with a Use button', pg.locator('#brew-suggestion .bss-use').inner_text()=='Use 9.3')
    pg.click('#brew-suggestion .bss-use'); pg.wait_for_timeout(200)
    ok('Use fills the grind', pg.evaluate("document.getElementById('r-grind').value")=='9.3')
    ok('and the button turns into ✓ Set', pg.locator('#brew-suggestion .bss-done').count()==1)
    pg.evaluate("document.getElementById('r-grind').value='9.5'; updateGrindMicrons()")
    ok('moving the grind away brings Use back', pg.locator('#brew-suggestion .bss-use').count()==1)
    # Recording where the grind came from
    t=logbrew('h',H); pg.click('#brew-suggestion .bss-use'); pg.evaluate("document.getElementById('r-dose').value='11'; saveRecipe()"); pg.wait_for_timeout(800)
    sg=pg.evaluate("state.recipes[0].suggested")
    ok('a brew made with the sweet spot records it, followed', sg=={'src':'sweet','grind':'9.3','followed':True}, sg)
    closeall(pg); t=logbrew('h',H); pg.evaluate("document.getElementById('r-grind').value='10'; document.getElementById('r-dose').value='11'; saveRecipe()"); pg.wait_for_timeout(800)
    sg=pg.evaluate("state.recipes[0].suggested")
    ok('shown but not used: recorded as not followed', sg and sg['src']=='sweet' and sg['followed']==False, sg)
    closeall(pg); pg.evaluate("state.recipes=state.recipes.slice(2); save()")
    pg.evaluate(f"openPlanNext('{last('h',H)}')"); pg.wait_for_timeout(400); pg.evaluate("savePlan()"); pg.wait_for_timeout(600)
    pid=pg.evaluate("state.plannedBrews[0].id"); pg.evaluate(f"brewPlan('{pid}')"); pg.wait_for_timeout(600)
    pg.evaluate("document.getElementById('r-dose').value='11'; saveRecipe()"); pg.wait_for_timeout(800)
    sg=pg.evaluate("state.recipes[0].suggested")
    ok('Brew now from Up next records the plan, followed', sg=={'src':'plan','grind':'9.3','followed':True}, sg)
    closeall(pg); pg.evaluate("state.recipes=state.recipes.slice(1); save()")
    t=logbrew('j',H)
    ok('last brew good: "Last brew good at 9.5 · repeat it"', 'LAST BREW GOOD' in t.upper() and '9.5' in t and 'repeat it' in t, t)
    t=logbrew('k',H,'e29')
    exp=pg.evaluate("(()=>{const ss=sweetSpot('k','AeroPress',90,'aeropress-hoffmann',195); const n=GRINDERS.find(g=>g.id==='e13'), s=GRINDERS.find(g=>g.id==='e29'); const vN=bracketAim(ss,n,planGrindStep(n,'AeroPress','255')); return roundTo(umToSettingRaw(s, settingToMicrons(n,String(vN))),0.1)})()")
    ok(f'different grinder: the sweet spot is carried across by particle size ({exp} on the 078S)', 'SWEET SPOT' in t.upper() and str(exp) in t and 'from your' in t.lower() and 'Still learning' in t, (t,exp))
    t=logbrew('k',H,'e13')
    ok('same grinder (Niche): line shows', 'SWEET SPOT' in t.upper(), t)
    closeall(pg); pg.evaluate("state.selectedCoffeeId='h'; state.selectedMethod='AeroPress'; state.selectedGrinderId='e29'; openRecipeModal(); setBrewPage('setup')"); pg.wait_for_timeout(500)
    pg.evaluate(f"state.selectedRecipeId='{C}'; renderBrewSuggestion()"); t=pg.inner_text('#brew-suggestion').strip()
    ok('2:2 with one brew: uses Hoffmann\'s bracket, shifted coarser for the longer contact (9.8, between 9.6 and 10)', '9.8' in t and 'between 9.6 and 10' in t, t)
    pg.evaluate("appSettings.suggestedStart=false")
    t=logbrew('h',H); ok('Suggested start off in Settings: no line', t=='', t)
    pg.evaluate("appSettings.suggestedStart=true")
    t=logbrew('n',H)
    ok('a coffee never brewed still gets the usual starting suggestion', 'Grind' in t and 'SWEET SPOT' not in t.upper(), t[:80])
    closeall(pg)
    pg.evaluate(f"editBrew('{last('h',H)}')"); pg.wait_for_timeout(500)
    ok('editing a brew: no line', pg.inner_text('#brew-suggestion').strip()=='')
    closeall(pg)
    # ---- Coffee page ----
    closeall(pg); pg.evaluate("showView('coffees'); showCoffeeDetail('h')"); pg.wait_for_timeout(500)
    rows=pg.evaluate("[...document.querySelectorAll('#view-coffees .css-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
    ok('coffee page: a Sweet spot section with one row per recipe', len(rows)==2 and pg.locator('#view-coffees .divider:has-text("Sweet spot")').count()==1, rows)
    ok('newest recipe first: 2:2 (9.8, between 9.6 and 10), then Hoffmann (9.3, between 9 and 9.5)', '2:2' in rows[0] and '9.8' in rows[0] and 'between 9.6 and 10' in rows[0] and 'HOFFMANN' in rows[1].upper() and '9.3' in rows[1] and 'between 9 and 9.5' in rows[1], rows)
    ok('it sits above the best-brew card', pg.evaluate("(()=>{const a=document.querySelector('#view-coffees .css-card'), b=document.querySelector('#view-coffees .bb-wrap, #view-coffees .bb-slide'); return !!a && !!b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)>0})()"))
    pg.locator('#view-coffees .css-row').nth(1).locator('.css-plan').click(); pg.wait_for_timeout(500)
    ok('Plan next opens the plan sheet from the last Hoffmann brew, at 9.3', pg.evaluate("document.getElementById('modal-plan').classList.contains('open')") and pg.evaluate(f"planDraft.from.id")==last('h',H) and pg.evaluate("planDraft.grind")==9.3)
    closeall(pg); pg.evaluate("showCoffeeDetail('j')"); pg.wait_for_timeout(400)
    t=pg.inner_text('#view-coffees .css-card')
    ok('last brew good: "9.5 · last brew good, repeat it", no confidence chip', '9.5' in t and 'last brew good, repeat it' in t and pg.locator('#view-coffees .css-card .ss-conf').count()==0, t)
    pg.evaluate("showCoffeeDetail('n')"); pg.wait_for_timeout(400)
    ok('coffee with no scored brews: no section', pg.locator('#view-coffees .css-card').count()==0 and pg.locator('#view-coffees .divider:has-text("Sweet spot")').count()==0)
    # Learning the contact-time figure from coffees brewed with both recipes
    closeall(pg)
    pg.evaluate(f"""(()=>{{ const um=g=>235+Math.round(g*55.56); let i=0;
      for (const c of ['L1','L2','L3','L4']) {{ state.coffees.push({{id:c,name:c,roaster:'R',roastDate:'{T}',weight:250}});
        for (const [g,ex,rec] of [[9,'over','{H}'],[9.5,'under','{H}'],[10,'over','{C}'],[10.5,'under','{C}']])
          state.recipes.push({{id:c+'-'+(i++),coffeeId:c,grinderId:'e29',method:'AeroPress',recipeId:rec,grind:String(g),grindUm:um(g),temp:'90',time:200,extraction:ex,createdAt:new Date(Date.now()-i*6e4).toISOString()}}); }}
      save(); }})()""")
    k=pg.evaluate("contactK()")
    ok(f'4 coffees brewed with both recipes: learns its own figure ({k["k"]:.0f}µm per doubling)', k['learned'] and k['n']==4 and 60<k['k']<90, k)
    pg.evaluate(f"openPlanNext('{last('h',C)}')"); pg.wait_for_timeout(500)
    t=pg.inner_text('#plan-sweetspot')
    ok('the pooled card says it was learned from your brews', f'learned from 4 of your recipe comparisons' in t and f'about {round(k["k"])}µm per doubling' in t, t)
    closeall(pg)
    pg.evaluate("state.recipes=state.recipes.filter(r=>!/^L/.test(r.coffeeId)); save()")
    ok('and forgets it again when those brews go', pg.evaluate("contactK().learned")==False)
    # Dark mode renders
    pg.evaluate("document.body.classList.add('dark-mode')"); logbrew('h',H)
    ok('dark mode: Use button readable', pg.evaluate("getComputedStyle(document.querySelector('.bss-use')).color")=='rgb(255, 255, 255)')
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
