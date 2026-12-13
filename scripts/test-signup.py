from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse
import json
root=Path('node_modules/.navigation-test').resolve()
origin='http://127.0.0.1:17981'
ws='10000000-0000-4000-8000-000000000001'
def handle(route):
    req=route.request
    if not req.url.startswith(origin+'/'):return route.abort()
    path=urlparse(req.url).path
    if path=='/api/public/institutions':
        directory.append(path)
        return route.abort()
    if path=='/api/auth/register':
        sent.append(req.post_data_json)
        return route.fulfill(status=202,json={'status':'pending'})
    if path.startswith('/api/'):return route.fulfill(status=401,json={})
    file=(root/(path.strip('/') or 'index.html')).resolve()
    if root not in file.parents or not file.is_file():return route.abort()
    route.fulfill(path=str(file))
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True)
    for width in [320,360,390,1440]:
        directory=[]
        sent=[]
        errors=[]
        page=browser.new_page(viewport=dict(width=width,height=870),service_workers='block',color_scheme='dark')
        page.route('**/*',handle)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_default_timeout(5000)
        page.goto(origin)
        page.locator('[autocomplete=username]').fill('previous@example.com')
        page.locator('input[type=password]').fill('signin-test-abcd')
        page.locator('.auth-switch').click()
        page.locator('.signup').wait_for()
        assert page.locator('form input').count()==4
        assert not page.locator('[type=email]').input_value()
        assert 'kurum' not in page.locator('.signup').inner_text().lower()
        assert not page.locator('.auth-security').count()
        assert not page.locator('input[type=password]').input_value()
        assert not page.locator('select').count()
        def fits():
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('.signup input,.signup select,.auth-submit,.auth-description,.auth-security')].every(el=>el.getBoundingClientRect().right<=document.querySelector('.auth-card').getBoundingClientRect().right)")
        fits()
        page.screenshot(path=str(root.parent/f'signup{width}.png'),full_page=True)
        page.locator('[autocomplete$=given-name]').fill('Deneme')
        page.locator('[autocomplete$=family-name]').fill('Test')
        page.locator('[type=email]').fill('test@example.com')
        page.locator('[type=password]').fill('signup-test-abcd')
        page.locator('.auth-submit').click()
        page.get_by_text('Başvurunuz alındı.',exact=False).wait_for()
        assert len(sent)==1 and set(sent[0])=={'firstName','surname','email','password'}
        assert not directory and not errors,(directory,errors)
        assert not page.locator('[type=password]').input_value()
        print(width,'OK')
        page.close()
    browser.close()