"""Exercise only the local PGlite fixture. No production account is used."""
import subprocess,base64,hashlib,hmac,time,struct
from playwright.sync_api import sync_playwright
origin='http://127.0.0.1:15173'
def login(page,user,password):
    page.goto(origin)
    page.locator('[autocomplete=username]').fill(user)
    page.locator('input[type=password]').fill(password)
    page.locator('form button.auth-submit').click()
    secret=page.locator('.mfa-qr code').inner_text()
    digest=hmac.new(base64.b32decode(secret+'='*(-len(secret)%8)),struct.pack('>Q',int(time.time()/30)),hashlib.sha1).digest()
    pos=digest[-1]&15
    number=(int.from_bytes(digest[pos:pos+4],'big')&0x7fffffff)%1000000
    page.locator('input[autocomplete=one-time-code]').fill(f'{number:06d}')
    page.locator('form button.auth-submit').click()
proc=subprocess.Popen(['node','--experimental-require-module','scripts/e2e-fixture.mjs','--staff'],stdout=subprocess.PIPE,text=True)
try:
    assert 'Synthetic UI fixture ready' in proc.stdout.readline()
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',headless=True)
        def new(width):
            page=browser.new_page(viewport=dict(width=width,height=900),service_workers='block')
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            page.set_default_timeout(8000)
            return page
        owner=new(1440)
        login(owner,'member@example.test','LocalTest!2026-Only')
        owner.locator('nav .nav-item').filter(has_text='Personel').first.click()
        owner.locator('button.staff-row').first.click()
        owner.get_by_text('Görev ata',exact=True).first.click()
        owner.get_by_text('Görevi kaydet').click()
        owner.locator('.duty-chip').wait_for()
        owner.get_by_text('Personel hesabı',exact=True).first.click()
        owner.get_by_label('Kendisine atanan işler').check()
        owner.get_by_label('Görevi okuduğunu bildirme').check()
        owner.get_by_text('Kullanıcı adı ve parola oluştur').click()
        owner.locator('.access-card dd').first.wait_for()
        name,temp=owner.locator('.access-card dd').all_inner_texts()
        owner.locator('.access-card').get_by_text('Kapat').click()
        staff=new(390)
        login(staff,name,temp)
        staff.locator('[name=current]').fill(temp)
        staff.locator('[name=password]').fill('Personal-test-only-2026')
        staff.locator('[name=repeat]').fill('Personal-test-only-2026')
        staff.get_by_text('Parolayı değiştir').click()
        staff.get_by_text('Okudum').click()
        staff.get_by_text('Okundu').wait_for()
        staff.reload()
        staff.get_by_text('Okundu').wait_for()
        assert not staff.locator('nav .nav-item').count()
        owner.get_by_text('Personel hesabı',exact=True).first.click()
        owner.get_by_text('Erişimi kapat').click()
        owner.locator('.access-card').get_by_text('Onayla').click()
        owner.get_by_text('Erişim kapatıldı.').wait_for()
        staff.get_by_text('Yenile').click()
        staff.locator('[role=alert]').wait_for()
        assert not staff.get_by_text('Okundu').count()
        browser.close()
        print('Local browser + API + PGlite staff flow OK')
finally:
    proc.terminate()
    proc.wait(timeout=10)
