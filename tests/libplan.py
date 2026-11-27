# v3.67: Plan next from a coffee's menu in the library
from playwright.sync_api import sync_playwright
import json, datetime
res=[]; errs=[]
def ok(n,c,i=''):
    res.append(bool(c)); print(('ok  ' if c else 'FAIL'), n, '' if c else i)
T=datetime.date.today().isoformat()
seed={'coffees':[{'id':'a','name':'Alpha','roaster':'R','roastDate':T,'weight':250},{'id':'b','name':'Bravo','roaster':'R','roastDate':T,'weight':250},
                 {'id':'f','name':'Frosty','roaster':'R','roastDate':T,'weight':250,'freezes':[{'from':T,'to':None}]}],
 'recipes':[{'id':'old','coffeeId':'a','grinderId':'e29','method':'Pourover','grind':'12','dose':'15','yield':'250','temp':'94','extraction':'good','createdAt':T+'T06:00:00Z'},
            {'id':'new','coffeeId':'a','grinderId':'e29','method':'AeroPress','recipeId':'aeropress-hoffmann','grind':'10','dose':'11','yield':'200','temp':'90','extraction':'under','createdAt':T+'T08:00:00Z'},
            {'id':'fz','coffeeId':'f','grinderId':'e29','method':'AeroPress','grind':'9','dose':'11','yield':'200','temp':'90','extraction':'over','createdAt':T+'T07:00:00Z'}]}
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices['Pixel 7']); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/dialed/index.html'); pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(800)
    for layout in ['list','grid']:
        pg.evaluate(f"appSettings.coffeeLayout='{layout}'; showView('coffees'); renderCoffeesView()"); pg.wait_for_timeout(400)
        pg.evaluate("showEditOverlay('coffee-a')"); pg.wait_for_timeout(200)
        btns=pg.evaluate("[...document.querySelectorAll('[data-overlay=\"coffee-a\"] .edit-overlay-btn')].map(b=>b.textContent.trim())")
        ok(f'{layout}: Plan next is first in the menu of a coffee with brews', btns and btns[0]=='Plan next', btns)
        pg.evaluate("hideEditOverlay('coffee-a')")
        btns=pg.evaluate("[...document.querySelectorAll('[data-overlay=\"coffee-b\"] .edit-overlay-btn')].map(b=>b.textContent.trim())")
        ok(f'{layout}: not shown for a coffee with no brews', 'Plan next' not in btns, btns)
    pg.evaluate("showEditOverlay('coffee-a')"); pg.wait_for_timeout(200)
    pg.click('[data-overlay="coffee-a"] .edit-overlay-btn:has-text("Plan next")'); pg.wait_for_timeout(500)
    ok('opens the plan sheet from the most recent brew (AeroPress 10, under)', pg.evaluate("document.getElementById('modal-plan').classList.contains('open')") and pg.evaluate("planDraft.from.id")=='new')
    ok('the menu closes', not pg.evaluate("document.querySelector('[data-overlay=\"coffee-a\"]').classList.contains('show')"))
    pg.evaluate("savePlan()"); pg.wait_for_timeout(700)
    ok('Add to Up next queues it', pg.evaluate("state.plannedBrews.length")==1 and pg.evaluate("state.plannedBrews[0].coffeeId")=='a')
    # Freezer copy uses its own menu id
    html=pg.evaluate("document.getElementById('view-coffees').innerHTML")
    ok('frozen coffee: Plan next in its menu too', "planFromCoffee('f')" in html)
    ok('no brews: a toast instead of an empty sheet', pg.evaluate("(()=>{document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id)); planFromCoffee('b'); return document.getElementById('modal-plan').classList.contains('open')})()")==False)
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
