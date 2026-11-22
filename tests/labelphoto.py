# v3.62: bag label photo has separate Take photo (camera) and Choose photo (picker) buttons
from playwright.sync_api import sync_playwright
import json, base64
res=[]; errs=[]
def ok(n,c,i=''):
    res.append(bool(c)); print(('ok  ' if c else 'FAIL'), n, '' if c else i)
# 2x2 PNG
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==')
seed={'coffees':[{'id':'a','name':'Alpha','roaster':'R','roastDate':'2026-11-10','weight':250}],'recipes':[]}
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices['Pixel 7']); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/dialed/index.html'); pg.evaluate("s=>localStorage.setItem('dialin_v2',s)",json.dumps(seed)); pg.reload(); pg.wait_for_timeout(700)
    pg.evaluate("resetCoffeeModal(); openModal('modal-coffee')"); pg.wait_for_timeout(500)
    btns=pg.locator('#c-label-preview-wrap .label-upload-btn')
    ok('two buttons: Take photo and Choose photo', [t.strip().lower() for t in btns.all_inner_texts()]==['take photo','choose photo'], btns.all_inner_texts())
    ok('camera input asks for the rear camera', pg.evaluate("document.getElementById('c-label-camera').getAttribute('capture')")=='environment')
    ok('picker input has no capture, so it opens your photos', not pg.evaluate("document.getElementById('c-label-input').hasAttribute('capture')"))
    bx=[btns.nth(i).bounding_box() for i in range(2)]
    ok('buttons side by side, same size, big enough to tap', abs(bx[0]['y']-bx[1]['y'])<1 and abs(bx[0]['width']-bx[1]['width'])<1 and bx[0]['height']>=44, bx)
    # Take photo opens the camera input
    pg.locator('#c-label-preview-wrap').scroll_into_view_if_needed()
    with pg.expect_file_chooser() as fc: btns.nth(0).click()
    ok('Take photo opens the camera input', fc.value.element.get_attribute('id')=='c-label-camera')
    fc.value.set_files({'name':'cam.png','mimeType':'image/png','buffer':PNG}); pg.wait_for_timeout(800)
    ok('photo from camera shows a preview', pg.locator('#c-label-preview-wrap .label-preview img').count()==1)
    ok('and is ready to save', pg.evaluate("!!pendingLabelDataUrl"))
    # Remove brings both buttons back and clears both inputs
    pg.click('.label-preview-remove'); pg.wait_for_timeout(300)
    ok('removing the photo brings both buttons back', pg.locator('#c-label-preview-wrap .label-upload-btn').count()==2)
    ok('and clears both inputs', pg.evaluate("document.getElementById('c-label-camera').value==='' && document.getElementById('c-label-input').value===''"))
    # Choose photo opens the picker input
    with pg.expect_file_chooser() as fc: pg.locator('#c-label-preview-wrap .label-upload-btn').nth(1).click()
    ok('Choose photo opens the photo picker input', fc.value.element.get_attribute('id')=='c-label-input')
    fc.value.set_files({'name':'pick.png','mimeType':'image/png','buffer':PNG}); pg.wait_for_timeout(800)
    pg.evaluate("document.getElementById('c-name').value='Beta'; document.getElementById('c-roaster').value='R'"); pg.evaluate("saveCoffee()"); pg.wait_for_timeout(900)
    ok('coffee saves with its photo', pg.evaluate("(()=>{const c=state.coffees.find(c=>c.name==='Beta'); return !!(c && (c.labelPhoto||c.hasPhoto||c.photo||c.photoId))})()"), pg.evaluate("JSON.stringify(state.coffees.find(c=>c.name==='Beta'))")[:300])
    # Opening Add again shows the two buttons fresh
    pg.evaluate("resetCoffeeModal(); openModal('modal-coffee')"); pg.wait_for_timeout(400)
    ok('a new coffee starts with both buttons again', pg.locator('#c-label-preview-wrap .label-upload-btn').count()==2)
    # Dark mode styling
    pg.evaluate("document.body.classList.add('dark-mode')"); pg.wait_for_timeout(200)
    bg=pg.evaluate("getComputedStyle(document.querySelector('#c-label-preview-wrap .label-upload-btn')).backgroundColor")
    ok('dark mode: buttons use the dark input colour', bg!='rgba(0, 0, 0, 0)' and bg!='rgb(255, 255, 255)', bg)
    ok('no page errors', not errs, errs)
    b.close()
print(sum(res),'/',len(res)); import sys; sys.exit(0 if all(res) else 1)
