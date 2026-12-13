from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse
import json
root=Path('node_modules/.navigation-test').resolve()
origin='http://127.0.0.1:17981'
ws='10000000-0000-4000-8000-000000000001'
member=dict(id=ws,status='approved',email='mock@example.test',first_name='Test',surname='Member',memberships=[dict(workspace_id=ws,role='owner')])
task=dict(id=ws,title='Kontrol işi',status='pending',priority='high',description='Test',staff_name='Örnek',due='2026-12-01',created_at='2026-12-01',updated_at='2026-12-01',mine=True,linked=True,version=1,overdue=True)
responses={'me':member,'workspaces':[dict(id=ws,name='Deneme Kurumu',role='owner',fiscal_year=2026)],'personnel':[],'financial-records':{'records':[]},'budgets':{'budgets':[]},'audits':{'runs':[]},'operations':dict(open_tasks=1,overdue=1,actions=0,findings=0,unread=0,role='owner'),'hub':dict(members=[],manager=True,role='owner',findings=[],cases=[]),'tasks':dict(tasks=[task],staff=[]),'timeline':[],'notifications':[dict(id=ws,task_id=ws,title='Test bildirimi',description='Aç',priority='normal',created_at='2026-12-01',read_at='2026-12-02',page='Görev Merkezi')]}
def handle(route):
    url=route.request.url
    if not url.startswith(origin+'/'):return route.abort()
    path=urlparse(url).path
    if path.startswith('/api/'):return route.fulfill(json=responses.get(path.split('/')[-1],{}))
    file=(root/(path.strip('/') or 'index.html')).resolve()
    if root not in file.parents or not file.is_file():return route.abort()
    route.fulfill(path=str(file))
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    for width in [1440,390]:
        page=browser.new_page(viewport=dict(width=width,height=880),service_workers='block')
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',handle)
        page.add_init_script("sessionStorage.setItem('hm_user',"+json.dumps(json.dumps(member))+");sessionStorage.setItem('hm_access_token','synthetic');localStorage.setItem('hm_install_dismissed','1')")
        page.set_default_timeout(4500)
        page.goto(origin)
        page.get_by_text('Kurum gündemi',exact=True).wait_for()
        page.set_default_timeout(1700)
        def click(s):page.get_by_text(s,exact=True).first.click()
        def nav(s):
            if width==390 and not page.locator('.sidebar.open').count():page.locator('.menu-toggle').click()
            page.locator('nav .nav-item').filter(has_text=s).first.click()
            page.wait_for_timeout(150)
        labels=page.locator('nav .nav-item span').all_inner_texts()
        for s in labels:
            nav(s)
            assert page.locator('h1').count()==1,s
            assert page.locator('h1').first.inner_text()==('Yönetim Özeti' if s=='Özet' else s),s
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),s
        print(width,len(labels),'routes passed')
        if width==1440:
            page.get_by_label('Menüyü daralt').click()
            page.get_by_label('Menüyü genişlet').click()
        nav('Personel')
        assert not page.locator('.data-actions,.period-select').count()
        click('Personel ekle')
        page.locator('.staff-add input').first.fill('Deneme')
        box=page.locator('.staff-side').bounding_box()
        assert box['x']>=0 and box['x']+box['width']<=width+1,box
        page.keyboard.press('Escape')
        assert not page.locator('.staff-add').count()
        nav('Özet')
        page.evaluate('window.scrollTo(0,document.body.scrollHeight)')
        page.wait_for_timeout(300)
        nav('Personel')
        print('scroll',page.evaluate('scrollY'),page.url)
        assert page.evaluate('scrollY')==0
        page.go_back()
        page.wait_for_url('**/#/ozet')
        page.go_forward()
        page.wait_for_url('**/#/personel')
        for dest,button in [('Gelir-Gider','Gelir / gider ekle'),('Denetim ve Kalite','Yeni denetim başlat')]:
            nav('Özet')
            click(button)
            page.locator('.modal-close').first.click()
            nav('Ayarlar')
            nav(dest)
            assert not page.locator('.modal-backdrop').count(),dest
        nav('Özet')
        click('Açık kalite aksiyonu')
        assert page.locator('.hub select').first.input_value()=='quality'
        nav('Özet')
        click('Bana atananlar · 1')
        page.locator('button.hub-row').first.click()
        page.wait_for_url('**/#/calisma-alani/'+ws)
        page.go_back()
        page.wait_for_url('**/#/calisma-alani/mine')
        page.go_forward()
        click('Görevi aç')
        page.locator('.ops-task[open]').wait_for()
        nav('Çalışma Alanı')
        assert not page.locator('.hub article').count()
        nav('Bildirimler')
        click('Görevlere git')
        page.wait_for_url('**/#/gorevler/'+ws)
        page.locator('.ops-task[open]').wait_for()
        for kind in ['Gelir','Gider']:
            nav('Özet')
            click('Toplam '+kind.lower())
            assert page.locator('.kind-filter').input_value()==kind
        assert not errors,errors
        print('navigation OK',width)
        page.close()
    browser.close()
