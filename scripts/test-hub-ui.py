from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse
import json
root=Path('node_modules/.navigation-test').resolve()
origin='http://127.0.0.1:17981'
ws='10000000-0000-4000-8000-000000000001'
member=dict(id=ws,status='approved',email='mock@example.test',first_name='Test',surname='Member',memberships=[dict(workspace_id=ws,role='owner')])
task=dict(id=ws,title='Kontrol işi',status='pending',priority='high',description='Test',staff_name='Örnek',due='2026-12-01',created_at='2026-12-01',updated_at='2026-12-01',mine=True,linked=True,version=1,overdue=True)
responses={'me':member,'workspaces':[dict(id=ws,name='Deneme Kurumu',role='owner',fiscal_year=2026)],'personnel':[],'financial-records':{'records':[]},'budgets':{'budgets':[]},'audits':{'runs':[]},'operations':dict(open_tasks=1,overdue=1,actions=0,findings=0,unread=0,role='owner'),'hub':dict(members=[],manager=True,role='owner',findings=[],cases=[]),'tasks':dict(tasks=[task],staff=[]),'timeline':[],'notifications':[]}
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
        responses['hub']['cases']=[]
        responses['financial-records']['records']=[]
        responses['budgets']['budgets']=[]
        page.goto(origin)
        try:
            page.get_by_text('Kurum gündemi',exact=True).wait_for()
            page.get_by_text('Bana atananlar · 1',exact=True).click()
            page.locator('button.hub-row').first.click()
            page.get_by_text('İşlem geçmişi',exact=True).wait_for()
            page.get_by_text('Yeni çalışma',exact=True).click()
            page.locator('.hub-form select').first.select_option('risk')
            page.locator('[name=probability]').wait_for()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
            print(width,'layout passed')
            page.evaluate("location.hash='/mali-analiz'")
            page.reload()
            page.get_by_text('Yıl sonu senaryosu',exact=True).wait_for()
            responses['budgets']['budgets']=[dict(id=str(m),category='Su',period_month=f'2026-{m:02}-01',amount=100) for m in range(1,13)]
            responses['financial-records']['records']=[dict(id=str(m),event_type='Gider',category='Su',period_month=f'2026-{m:02}-01',amount=120) for m in range(1,4)]
            page.clock.set_fixed_time('2026-08-15T10:00:00Z')
            responses['hub']['cases']=[dict(task_id=ws,stage='draft',version=1,kind='risk',details=dict(probability=3,impact=5))]
            page.evaluate("location.hash='/asistan'")
            page.reload()
            page.get_by_label('Ay seçimi').select_option('2')
            ck=page.locator('.cockpit')
            ck.locator('.ck-bars button').first.click()
            assert '120,00' in ck.locator('output').inner_text() and '100,00' in ck.locator('output').inner_text()
            for name,expected in [('Personel','personel'),('Kalite','bulgu'),('Görevler','1 açık görev'),('Riskler','1 açık risk')]:
                ck.locator('.ck-cards button').filter(has_text=name).click()
                ck.locator('.ck-bars button').first.click()
                assert expected in ck.locator('output').inner_text()
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            early=page.locator('.early')
            early.get_by_text('Yıl sonu aşım riski',exact=False).wait_for()
            assert '240,00' in early.locator('.early-alert').inner_text()
            assert '60,00' in early.locator('.early-row').inner_text()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            early.get_by_text('Mali analizi aç',exact=False).click()
            page.get_by_text('Yıl sonu senaryosu',exact=True).wait_for()
            page.evaluate("location.hash='/asistan'")
            page.reload()
            daily=page.locator('.daily')
            daily.get_by_text('Acil · 3 × 5 = 15').wait_for()
            daily.get_by_role('button',name='Geciken 1').click()
            daily.get_by_text('Kontrol işi').wait_for()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            daily.locator('.daily-item').click()
            page.get_by_text('İşlem geçmişi',exact=True).wait_for()
            page.evaluate("location.hash='/asistan'")
            page.reload()
            responses['hub']['manager']=False
            page.reload()
            page.get_by_label('Yönetici sorusu').wait_for()
            assert not page.locator('.cockpit,.early,.daily').count()
            responses['hub']['manager']=True
            page.get_by_text("Geciken görevler" ,exact=True).click()
            page.locator('button.hub-row').first.wait_for()
            page.evaluate("location.hash='/finans'")
            page.reload()
            page.locator('input[accept*="csv"]').first.set_input_files(dict(name='local.csv',mimeType='text/csv',buffer='Tür;Kalem;Tutar;Dönem\\nGider;Elektrik;100;2026-12\\nGider;Elektrik;100;2026-12'.replace('\\n','\n').encode()))
            page.get_by_text('Önizlemeden çıkar',exact=True).click()
            page.get_by_text('1 geçerli satır',exact=False).wait_for()
            assert not errors,errors
        except Exception:
            print(errors,page.locator('body').inner_text()[:450])
            raise
        page.close()
    browser.close()
