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
    if path.endswith('/recheck'):
        body=route.request.post_data_json
        success=body['recheckResult']=='passed'
        return route.fulfill(json=dict(status='closed' if success else 'recheck_failed',check=dict(id=1+int(success),event_type='finding_closed' if success else 'recheck_failed',occurred_at='2026-08-15T09:00:00Z')))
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
        responses['hub'].update(cases=[],findings=[])
        responses['tasks']['tasks']=[task]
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
            responses['hub']['findings']=[dict(id=ws,department='Test',finding_text='Açık bulgu',source_question_id='K1')]
            responses['tasks']['tasks']=[task,dict(task,id='second',title='Düzeltme',overdue=False,status='done')]
            responses['hub']['cases']=[dict(task_id=i,kind='quality',stage=stage,finding_id=ws,details=dict(cause='Eğitim eksikliği')) for i,stage in [(ws,'returned'),('second','approved')]]
            page.get_by_text('DÖF takibi',exact=True).click()
            page.get_by_text('1 / 2 faaliyet onaylandı',exact=False).wait_for()
            page.get_by_label('Bulgu ara').fill('EĞİTİM')
            page.get_by_label('Bulgu durumu').select_option('late')
            assert page.locator('.quality-case').count()==1
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.get_by_text('Bu bulguya faaliyet ekle').click()
            assert page.locator('[name=findingId]').input_value()==ws
            responses['tasks']['tasks']=[task]
            responses['hub'].update(cases=[],findings=[])
            print(width,'quality and layout passed')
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
            question=next(q for q in json.loads(Path('src/audit-questions.json').read_text(encoding='utf8'))['questions'] if q.get('answerMeaning')!='finding-status')
            run=dict(id=ws,source_id=question['sourceId'],status='open',department='Test',scope='Birim',fieldwork_date='2026-08-01')
            responses['audits']=dict(runs=[run])
            responses['details']=dict(run=run,answers=[dict(source_question_id=question['id'],answer='Hayır')],findings=[dict(id=ws,source_question_id=question['id'],finding_text='Kontrol',status='open',action_text='Eğitim')])
            page.evaluate("location.hash='/denetimler'")
            page.reload()
            group=page.locator('.criterion-group').filter(has=page.get_by_label('Etkinlik kontrolü'))
            group.locator('summary').first.click()
            for outcome,proof in [('failed','Ref-A'),('passed','Ref-B')]:
                page.get_by_placeholder('Tekrar kontrol kanıtı',exact=False).fill(proof)
                page.get_by_label('Etkinlik kontrolü').select_option(outcome)
                page.get_by_role('button',name='Kontrolü kaydet',exact=False).click()
                if outcome=='failed':page.get_by_text('Son kontrol etkisiz.',exact=False).wait_for()
            page.get_by_text('Bulgu kapatıldı',exact=True).first.wait_for()
            page.get_by_text('Etkinlik geçmişi (2)').click()
            for proof in ['Ref-A','Ref-B']:page.get_by_text('Kanıt · '+proof).wait_for()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            responses['audits']=dict(runs=[])
            print(width,'effectiveness passed')
            assert not errors,errors
        except Exception:
            print(errors,page.locator('body').inner_text()[:450])
            raise
        page.close()
    browser.close()
