# v3.63: edit a plan in Up next; the stepless snap rule applied to every stepless grinder
from playwright.sync_api import sync_playwright
import json, datetime
res=[]; errs=[]
def ok(n,c,i=''):
    res.append(bool(c)); print(('ok  ' if c else 'FAIL'), n, '' if c else i)
T=datetime.date.today().isoformat()
seed={'coffees':[{'id':'a','name':'Alpha','roaster':'R','roastDate':T,'weight':250},{'id':'b','name':'Bravo','roaster':'R','roastDate':T,'weight':250}],
 'recipes':[{'id':'r1','coffeeId':'a','grinderId':'e29','method':'Pourover','grind':'10','dose':'15','yield':'250','temp':'94','time':'3:00','extraction':'under','rating':6,'createdAt':T+'T08:00:00Z'},
            {'id':'r2','coffeeId':'b','grinderId':'e13','method':'Espresso','grind':'40','dose':'18','yield':'36','temp':'93','time':'0:28','extraction':'over','rating':5,'createdAt':T+'T07:00:00Z'}]}
OPEN="[...document.querySelectorAll('.modal-overlay.open')].map(m=>m.id)"
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices['Pixel 7']); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/dialed/index.html'); pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(700)
    # Two plans in the queue
    for rid in ['r1','r2']:
        pg.evaluate(f"openPlanNext('{rid}')"); pg.wait_for_timeout(400); pg.evaluate("savePlan()"); pg.wait_for_timeout(900)
    plans=pg.evaluate("state.plannedBrews.map(p=>({id:p.id,c:p.coffeeId,g:p.grind,t:p.temp}))")
    ok('two plans queued', len(plans)==2, plans)
    pg.evaluate("showView('dashboard')"); pg.wait_for_timeout(400)
    ok('each Up next card has an Edit button', pg.locator('#upnext-list .upnext-card button:has-text("Edit")').count()==2)
    first=plans[0]
    pg.locator(f'#upnext-list [data-plan-id="{first["id"]}"] button:has-text("Edit")').click(); pg.wait_for_timeout(500)
    ok('Edit opens the plan sheet', pg.evaluate(OPEN)==['modal-plan'], pg.evaluate(OPEN))
    ok('titled Edit plan, with Save changes and Cancel', [pg.inner_text('#plan-title'), pg.inner_text('#plan-save').lower(), pg.inner_text('#plan-cancel').lower()]==['Edit plan','save changes','cancel'])
    ok('opens at the plan\'s grind (9.5 after an under-extracted 10)', pg.evaluate("planDraft.grind")==9.5 and pg.evaluate("document.getElementById('plan-grind-range').value")=='9.5', pg.evaluate("planDraft.grind"))
    ok('Finer is selected', pg.evaluate("document.querySelector('#plan-grind-chips .selected').dataset.dir")=='finer')
    # Change it: coarser instead, hotter, and a note
    pg.evaluate("setPlanDir('grind','same'); setPlanDir('temp','hotter')"); pg.fill('#plan-note','Slower pour'); pg.click('#plan-save'); pg.wait_for_timeout(900)
    after=pg.evaluate("state.plannedBrews.map(p=>({id:p.id,c:p.coffeeId,g:p.grind,t:p.temp,n:p.note,gd:p.grindDir,td:p.tempDir}))")
    ok('plan updated in place: same id, same position', [x['id'] for x in after]==[x['id'] for x in plans], after)
    ok('new values saved', after[0]['g']=='10' and after[0]['t']=='95' and after[0]['n']=='Slower pour' and after[0]['gd']=='same' and after[0]['td']=='hotter', after[0])
    ok('other plan untouched', after[1]==dict(after[1], g=plans[1]['g'], t=plans[1]['t']))
    ok('card shows the new values', '95°C' in pg.inner_text(f'#upnext-list [data-plan-id="{first["id"]}"]') and 'Slower pour' in pg.inner_text(f'#upnext-list [data-plan-id="{first["id"]}"]'))
    # Edit again: opens at the saved values and note; Cancel changes nothing
    pg.locator(f'#upnext-list [data-plan-id="{first["id"]}"] button:has-text("Edit")').click(); pg.wait_for_timeout(500)
    ok('reopens at saved values and note', pg.evaluate("[planDraft.grind, planDraft.temp, document.getElementById('plan-note').value]")==[10,95,'Slower pour'])
    pg.click('#plan-cancel'); pg.wait_for_timeout(400)
    ok('Cancel leaves the plan as it was', pg.evaluate("state.plannedBrews[0].temp")=='95' and len(pg.evaluate("state.plannedBrews"))==2)
    # A normal Plan next afterwards is back to the usual wording and adds rather than edits
    pg.evaluate("openPlanNext('r1')"); pg.wait_for_timeout(400)
    ok('Plan next from a brew still says Plan next brew / Add to Up next', [pg.inner_text('#plan-title'), pg.inner_text('#plan-save').lower()]==['Plan next brew','add to up next'] and not pg.evaluate("planDraft.editId"))
    pg.click('#plan-cancel'); pg.wait_for_timeout(300)
    # Brew it was based on has been deleted: edit still works from what the plan remembers
    pg.evaluate("state.recipes = state.recipes.filter(r=>r.id!=='r2'); save(); renderDashboard()"); pg.wait_for_timeout(400)
    second=plans[1]['id']
    pg.locator(f'#upnext-list [data-plan-id="{second}"] button:has-text("Edit")').click(); pg.wait_for_timeout(500)
    ok('editing a plan whose brew was deleted still opens', pg.evaluate(OPEN)==['modal-plan'] and pg.evaluate("planDraft.grindBase")==40, pg.evaluate("planDraft && planDraft.grindBase"))
    pg.evaluate("setPlanDir('temp','cooler')"); pg.click('#plan-save'); pg.wait_for_timeout(800)
    ok('and saves', pg.evaluate(f"state.plannedBrews.find(p=>p.id==='{second}').temp")=='92')
    # Brew now still works after editing
    pg.locator(f'#upnext-list [data-plan-id="{first["id"]}"] button:has-text("Brew now")').click(); pg.wait_for_timeout(700)
    ok('Brew now fills Log Brew with the edited values', pg.evaluate("[document.getElementById('r-grind').value, document.getElementById('r-temp').value]")==['10','95'])
    pg.evaluate("document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id))"); pg.wait_for_timeout(300)

    # Snap rule on every stepless grinder
    sn=lambda gid: pg.evaluate(f"JSON.stringify(grinderSnap(GRINDERS.find(g=>g.id==='{gid}')))")
    ok('078S keeps its own rule: 0.1 to 5, then 0.5', sn('e29')=='[[0,5,0.1],[5,18,0.5]]', sn('e29'))
    ok('078 gets 0.1 then 0.5', sn('e30')=='[[0,3,0.1],[3,18,0.5]]', sn('e30'))
    ok('Niche Zero: 2 then 10', sn('e13')=='[[0,170,2],[170,360,10]]', sn('e13'))
    ok('stepped grinders do not snap', pg.evaluate("GRINDERS.filter(g=>!g.stepless).every(g=>grinderSnap(g)===null)"))
    ok('every stepless grinder has a rule that covers its whole dial', pg.evaluate("GRINDERS.filter(g=>g.stepless).every(g=>{const s=grinderSnap(g),sc=grinderScale(g);return s&&s[0][0]===sc.s0&&s[s.length-1][1]===sc.s1&&s.every(b=>b[2]>0)})"))
    ok('coarse step never more than 5× the fine step', pg.evaluate("GRINDERS.filter(g=>g.stepless).every(g=>{const s=grinderSnap(g);return s.length<2||s[1][2]<=5*s[0][2]+1e-9})"))
    # In Log Brew: the Niche slider snaps, and the hint says so
    pg.evaluate("state.selectedCoffeeId='a'; openRecipeModal()"); pg.wait_for_timeout(500)
    pg.evaluate("state.selectedGrinderId='e13'; state.selectedMethod='Espresso'; syncBrewSliders()"); pg.wait_for_timeout(200)
    pg.evaluate("slideBrew('grind','37.3')"); v1=pg.evaluate("document.getElementById('r-grind').value")
    pg.evaluate("slideBrew('grind','233.7')"); v2=pg.evaluate("document.getElementById('r-grind').value")
    ok('Niche slider snaps to 2 at the fine end and 10 above', (v1,v2)==('38','230'), (v1,v2))
    ok('hint describes the steps', pg.inner_text('#r-grind-hint')=='Full grinder range · steps of 2 to 170, then 10', pg.inner_text('#r-grind-hint'))
    pg.evaluate("document.getElementById('r-grind').value='41.3'; updateGrindMicrons(); syncBrewSliders()"); pg.wait_for_timeout(200)
    ok('typed values are kept as typed', pg.evaluate("document.getElementById('r-grind').value")=='41.3')
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
