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
        pg.wait_for_timeout(300); btns=pg.evaluate("[...document.querySelectorAll('#as-list .as-row .as-label')].map(b=>b.firstChild.textContent.trim())")
        ok(f'{layout}: Plan next is first in the menu of a coffee with brews', btns and btns[0]=='Plan next brew', btns)
        pg.evaluate("closeModal('modal-actions')"); pg.wait_for_timeout(300); pg.evaluate("showEditOverlay('coffee-b')"); pg.wait_for_timeout(300)
        btns=pg.evaluate("[...document.querySelectorAll('#as-list .as-row .as-label')].map(b=>b.firstChild.textContent.trim())"); pg.evaluate("closeModal('modal-actions')"); pg.wait_for_timeout(300)
        ok(f'{layout}: not shown for a coffee with no brews', 'Plan next brew' not in btns, btns)
    pg.evaluate("showEditOverlay('coffee-a')"); pg.wait_for_timeout(200)
    pg.click('#as-list .as-row:has-text("Plan next")'); pg.wait_for_timeout(500)
    ok('opens the plan sheet from the most recent brew (AeroPress 10, under)', pg.evaluate("document.getElementById('modal-plan').classList.contains('open')") and pg.evaluate("planDraft.from.id")=='new')
    ok('the menu closes', pg.locator('#modal-actions.open').count()==0)
    pg.evaluate("savePlan()"); pg.wait_for_timeout(700)
    ok('Add to Up next queues it', pg.evaluate("state.plannedBrews.length")==1 and pg.evaluate("state.plannedBrews[0].coffeeId")=='a')
    # Freezer copy uses its own menu id
    html=pg.evaluate("document.getElementById('view-coffees').innerHTML")
    ok('frozen coffee: Plan next in its menu too', "planFromCoffee('f')" in html)
    ok('no brews: a toast instead of an empty sheet', pg.evaluate("(()=>{document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id)); planFromCoffee('b'); return document.getElementById('modal-plan').classList.contains('open')})()")==False)
    # ---- The actions sheet itself ----
    pg.evaluate("document.querySelectorAll('.modal-overlay.open').forEach(m=>closeModal(m.id)); appSettings.coffeeLayout='list'; showView('coffees'); renderCoffeesView()"); pg.wait_for_timeout(400)
    pg.locator('#coffees-list .card-wrap', has_text='Alpha').locator('.card-more').click(); pg.wait_for_timeout(400)
    ok('⋯ opens a sheet from the bottom', pg.locator('#modal-actions.open').count()==1)
    ok('header names the coffee and roaster', 'Alpha' in pg.inner_text('#as-head') and 'R' in pg.inner_text('#as-head .as-sub'))
    rows=pg.evaluate("[...document.querySelectorAll('#as-list .as-row')].map(b=>b.querySelector('.as-label').firstChild.textContent.trim())")
    ok('Plan next first, Delete last, no Cancel', rows[0]=='Plan next brew' and rows[-1]=='Delete coffee' and 'Cancel' not in rows and 'Edit coffee' in rows, rows)
    ok('Delete is red and set apart', pg.evaluate("(()=>{const d=[...document.querySelectorAll('#as-list .as-row')].pop(); return d.classList.contains('danger') && d.previousElementSibling.classList.contains('as-sep')})()"))
    ok('Plan next says what it plans from', 'From your last AeroPress' in pg.inner_text('#as-list'))
    ok('rows are big enough to tap', pg.evaluate("Math.min(...[...document.querySelectorAll('#as-list .as-row')].map(b=>b.getBoundingClientRect().height))")>=48)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(350)
    ok('Escape closes it', pg.locator('#modal-actions.open').count()==0)
    pg.locator('#coffees-list .card-wrap', has_text='Alpha').locator('.card-more').click(); pg.wait_for_timeout(300)
    pg.evaluate("history.back()"); pg.wait_for_timeout(500)
    ok('Android back closes it and stays in the library', pg.locator('#modal-actions.open').count()==0 and pg.evaluate("state.currentView")=='coffees')
    pg.locator('#coffees-list .card-wrap', has_text='Alpha').locator('.card-more').click(); pg.wait_for_timeout(300)
    pg.locator('#as-list .as-row', has_text='Edit').click(); pg.wait_for_timeout(500)
    ok('Edit coffee opens the editor and the sheet closes', pg.locator('#modal-coffee.open').count()==1 and pg.locator('#modal-actions.open').count()==0)
    pg.evaluate("closeModal('modal-coffee')"); pg.wait_for_timeout(300)
    # Brew menu: same sheet
    pg.evaluate("showCoffeeDetail('a')"); pg.wait_for_timeout(500)
    pg.evaluate("showEditOverlay('brew-new')"); pg.wait_for_timeout(300)
    rows=pg.evaluate("[...document.querySelectorAll('#as-list .as-row')].map(b=>b.querySelector('.as-label').firstChild.textContent.trim())")
    ok('brew ⋯ uses the same sheet: Plan next (from this brew), Edit brew, Delete brew', rows[0]=='Plan next brew' and 'Edit brew' in rows and rows[-1]=='Delete brew' and 'From this brew' in pg.inner_text('#as-list'), rows)
    ok('brew header shows coffee, recipe and grind', 'Alpha' in pg.inner_text('#as-head') and 'grind 10' in pg.inner_text('#as-head'))
    pg.locator('#as-list .as-row', has_text='Delete').click(); pg.wait_for_timeout(400)
    ok('Delete brew asks to confirm', pg.locator('#modal-confirm-delete.open').count()==1 and pg.locator('#modal-actions.open').count()==0)
    pg.evaluate("closeModal('modal-confirm-delete')")
    pg.evaluate("document.body.classList.add('dark-mode'); showEditOverlay('brew-new')"); pg.wait_for_timeout(300)
    ok('dark mode: rows use the light text colour', pg.evaluate("getComputedStyle(document.querySelector('#as-list .as-row')).color")!='rgb(18, 60, 39)')
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
