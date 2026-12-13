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
    for width in [1440,390]:
        page=browser.new_page(viewport=dict(width=width,height=880),service_workers='block')
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',handle)
        page.add_init_script("sessionStorage.setItem('hm_user',"+json.dumps(json.dumps(member))+");sessionStorage.setItem('hm_access_token','synthetic');localStorage.setItem('hm_install_dismissed','1')")
        page.set_default_timeout(4500)
        requests=[]
        page.on('request',lambda req: requests.append(req.url) if '/assets/xlsx-' in req.url else None)
        page.goto(origin)
        page.get_by_text('Kurum gündemi',exact=True).wait_for()
        page.set_default_timeout(1700)
        def nav(label):
            if width==390 and not page.locator('.sidebar.open').count():
                page.locator('.menu-toggle').click()
            page.locator('nav .nav-item').filter(has_text=label).first.click()
        nav('Personel')
        button=page.get_by_text('Şablonu indir',exact=True)
        button.wait_for()
        assert not requests,requests
        with page.expect_download() as template:
            button.click()
        assert len(requests)==1,requests
        page.locator('input[type=file]').first.set_input_files(dict(name='test.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=template.value.path().read_bytes()))
        page.get_by_text('1 kayıt hazır').wait_for()
        assert 'Ayşe' in page.locator('.staff-preview').inner_text()
        nav('Bütçe')
        with page.expect_download() as budget:
            page.get_by_text('Excel',exact=True).first.click()
        from zipfile import ZipFile
        with ZipFile(budget.value.path()) as wb:
            assert wb.testzip() is None
            assert 'Bütçe-Gerçekleşen' in wb.read('xl/workbook.xml').decode()
            assert '1500000' in wb.read('xl/worksheets/sheet1.xml').decode()
        assert len(requests)==1 and not errors,(requests,errors)
        print(width,'lazy loading, template, preview, budget OK')
        from xml.etree import ElementTree as ET
        with ZipFile(budget.value.path()) as wb:
            cells=ET.fromstring(wb.read('xl/worksheets/sheet1.xml')).findall('.//{*}row')[1]
            plan,spent,gap=[float(c.find('{*}v').text) for c in cells[1:4]]
        assert gap==spent-plan
        fmt=lambda n:format(int(n),',').replace(',','.')
        screen=page.locator('.budget-cat-top').first.inner_text()
        assert fmt(plan) in screen and fmt(spent) in screen,screen
        with page.expect_popup(timeout=6000) as popup:
            page.get_by_text('PDF',exact=True).first.click()
        planned=popup.value
        vals=planned.locator('tbody tr').first.locator('td').all_inner_texts()
        assert vals[1:4]==['₺ '+fmt(n) for n in (plan,spent,gap)],vals
        planned.close()
        print(width,'matched plan, expense, variance',plan,spent,gap)
        original=responses['budgets']
        responses['budgets']={'budgets':[]}
        page.reload()
        page.get_by_text('Bütçe girilmedi',exact=True).first.wait_for(timeout=8000)
        page.get_by_text('Hesaplanamaz',exact=True).first.wait_for()
        with page.expect_download(timeout=8000) as missing:
            page.get_by_text('Excel',exact=True).first.click()
        with ZipFile(missing.value.path()) as wb:
            xml=wb.read('xl/worksheets/sheet1.xml').decode()
            assert 'Girilmedi' in xml and xml.count('Hesaplanamaz')==2
        with page.expect_popup(timeout=6000) as opened:
            page.get_by_text('PDF',exact=True).first.click()
        report=opened.value
        report.locator('.kpi').filter(has_text='Hesaplanamaz').wait_for(timeout=6000)
        assert 'Girilmedi' in report.locator('tbody').first.inner_text()
        assert 'Hesaplanamaz' in report.locator('tbody').first.inner_text()
        assert report.pdf().startswith(b'%PDF')
        report.close()
        responses['budgets']=original
        assert not errors,errors
        print(width,'screen Excel print and PDF checks passed')
        page.close()
    browser.close()
