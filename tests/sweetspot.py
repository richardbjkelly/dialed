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
    r={'id':f'{cid}{n[0]}','coffeeId':cid,'grinderId':grinder,'method':'AeroPress','recipeId':rec,'grind':g,'grindUm':um(g),'dose':'11','yield':'200','temp':temp,'time':time,'extraction':ex,'rating':rating,
       'createdAt':(datetime.datetime(2026,11,20)+datetime.timedelta(hours=n[0])).isoformat()+'Z'}
    if grade: r['extGrade']=grade
    return r
H,C='aeropress-hoffmann','my-22'
seed={'coffees':[{'id':c,'name':nm,'roaster':'R','roastDate':T,'weight':250} for c,nm in [('h','Hotel'),('j','Juliet'),('k','Kilo'),('n','November')]],
 'recipes':[
   # Hotel: Hoffmann (≈3:15) bracketed at 9 / 9.5; the 2:2 recipe (≈4:45) once, under at 10
   brew('h','10','under',H,195), brew('h','9','over',H,195), brew('h','9.5','under',H,195,'slight'), brew('h','10','under',C,285),
   # Juliet: last brew good
   brew('j','9','over',H,195), brew('j','9.5','good',H,195,rating=8),
   # Kilo: brewed on another grinder
   brew('k','40','under',H,195,grinder='e13'), brew('k','36','over',H,195,grinder='e13')]}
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
    adj=round(-50*math.log2(195/285))
    ok('2:2 with one brew pools all 4 brews', ss['n']==4 and ss['pooled'], ss)
    ok(f'Hoffmann brews count as {adj}µm coarser (shorter contact), its own brew unchanged', all(d==adj for r,d in ss['xs'] if r==H) and all(d==0 for r,d in ss['xs'] if r==C), ss['xs'])
    pg.evaluate(f"openPlanNext('{last('h',C)}')"); pg.wait_for_timeout(500)
    t=pg.inner_text('#plan-sweetspot')
    ok('pooled card says it includes your other recipes, allowing for contact time', 'Includes your other AeroPress recipes, allowing for their contact time and temperature' in t, t)
    ok('pooled card is titled by method, not one recipe', 'HOTEL, AEROPRESS' in t.upper(), t[:60])
    closeall(pg)
    # Contact time matters: a longer recipe needs a coarser grind for the same result
    a=pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,'{C}',285), g=GRINDERS.find(x=>x.id==='e29'); return umToSettingRaw(g,s.aim)}})()")
    b2=pg.evaluate(f"(()=>{{const s=sweetSpot('h','AeroPress',90,null,195); return s}})()")
    ok('longer contact time moves the pooled aim coarser than Hoffmann\'s 9.33', a>9.33, a)
    ok('recipe typical time comes from your own brews', pg.evaluate(f"recipeTypicalSecs('AeroPress','{C}')")==285 and pg.evaluate(f"recipeTypicalSecs('AeroPress','{H}')")==195)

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
    t=logbrew('j',H)
    ok('last brew good: "Last brew good at 9.5 · repeat it"', 'LAST BREW GOOD' in t.upper() and '9.5' in t and 'repeat it' in t, t)
    t=logbrew('k',H,'e29')
    ok('different grinder from the last brew: no line', t=='', t)
    t=logbrew('k',H,'e13')
    ok('same grinder (Niche): line shows', 'SWEET SPOT' in t.upper(), t)
    closeall(pg); pg.evaluate("state.selectedCoffeeId='h'; state.selectedMethod='AeroPress'; state.selectedGrinderId='e29'; openRecipeModal(); setBrewPage('setup')"); pg.wait_for_timeout(500)
    pg.evaluate(f"state.selectedRecipeId='{C}'; renderBrewSuggestion()"); t=pg.inner_text('#brew-suggestion').strip()
    ok('2:2 with one brew: uses Hoffmann\'s bracket, shifted coarser for the longer contact (9.8, between 9.5 and 10)', '9.8' in t and 'between 9.5 and 10' in t, t)
    pg.evaluate("appSettings.suggestedStart=false")
    t=logbrew('h',H); ok('Suggested start off in Settings: no line', t=='', t)
    pg.evaluate("appSettings.suggestedStart=true")
    t=logbrew('n',H)
    ok('a coffee never brewed still gets the usual starting suggestion', 'Grind' in t and 'SWEET SPOT' not in t.upper(), t[:80])
    closeall(pg)
    pg.evaluate(f"editBrew('{last('h',H)}')"); pg.wait_for_timeout(500)
    ok('editing a brew: no line', pg.inner_text('#brew-suggestion').strip()=='')
    closeall(pg)
    # Dark mode renders
    pg.evaluate("document.body.classList.add('dark-mode')"); logbrew('h',H)
    ok('dark mode: Use button readable', pg.evaluate("getComputedStyle(document.querySelector('.bss-use')).color")=='rgb(255, 255, 255)')
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
