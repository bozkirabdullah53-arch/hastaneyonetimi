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
    responses['financial-records']['records']=[dict(id=str(i)+k,event_type=k,amount=v,category='Enerji',unit_name='Test',period_month=f'2026-{i:02}-01',created_at='2026-12-10',status='draft') for i,x in enumerate([52,64,60,80,74,91,104,89,105,121,112,139],1) for k,v in [('Gelir',x*10000),('Gider',(x-15+i%4*6)*10000)]]
    responses['budgets']['budgets']=[dict(id='demo',period_month=f'2026-{i:02}-01',amount=1500000,category='Enerji') for i in range(1,13)]
    for i,(name,amount,plan) in enumerate([('Bakım',110,100),('Sarf',100,100),('Gıda',90,100),('Lojistik',70,None)]):
        responses['financial-records']['records'].append(dict(id='ex'+str(i),event_type='Gider',amount=amount,category=name,unit_name='Test',period_month='2026-12-01',created_at='2026-12-10',status='draft'))
        if plan is not None:
            responses['budgets']['budgets'].append(dict(id='b'+str(i),period_month='2026-12-01',amount=plan,category=name))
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
        month=page.get_by_label('Ay seçimi')
        month.select_option('11')
        panel=page.locator('.decisions')
        panel.get_by_text('Tüm uyarıları göster (4)').click()
        for kind,name in [('over','Bakım'),('missing','Lojistik'),('full','Sarf'),('near','Gıda')]:
            assert name in panel.locator('.signal.'+kind).inner_text()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        panel.screenshot(path=str(root.parent/('decisions'+str(width)+'.png')))
        month.select_option('0')
        assert panel.locator('.signal').count()==0
        month.select_option('11')
        panel.locator('.signal.over').click()
        page.locator('main[data-page="Bütçe"]').wait_for()
        page.go_back()
        panel.get_by_text('1 geciken görev').click()
        assert page.get_by_label('Durum filtresi').input_value()=='late'
        assert not errors,errors
        print(width,'alerts, month, budget, tasks OK')
        page.close()
    browser.close()
