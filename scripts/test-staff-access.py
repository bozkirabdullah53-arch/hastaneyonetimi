from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse
import json
root=Path('node_modules/.navigation-test').resolve()
origin='http://127.0.0.1:17981'
ws='10000000-0000-4000-8000-000000000001'
member=dict(id=ws,status='approved',email='mock@example.test',first_name='Test',surname='Member',memberships=[dict(workspace_id=ws,role='owner')])
task=dict(id=ws,title='Kontrol işi',status='pending',priority='high',description='Test',staff_name='Örnek',due='2026-12-01',created_at='2026-12-01',updated_at='2026-12-01',mine=True,linked=True,version=1,overdue=True)
responses={'me':member,'workspaces':[dict(id=ws,name='Deneme Kurumu',role='owner',fiscal_year=2026)],'personnel':[],'financial-records':{'records':[]},'budgets':{'budgets':[]},'audits':{'runs':[]},'operations':dict(open_tasks=1,overdue=1,actions=0,findings=0,unread=0,role='owner'),'hub':dict(members=[],manager=True,role='owner',findings=[],cases=[]),'tasks':dict(tasks=[task,dict(task,id='second',title='Arşiv',status='done',seen=True)],staff=[]),'timeline':[],'notifications':[]}
def handle(route):
    url=route.request.url
    if not url.startswith(origin+'/'):return route.abort()
    path=urlparse(url).path
    if path.endswith('/access') and route.request.method=='GET':
        return route.fulfill(json=dict(actionKeys=['comment','active','blocked','done']))
    if route.request.method=='POST':
        if path.endswith('/action'):
            assert route.request.post_data_json['event']=='active'
            task['status']='active'
            return route.fulfill(json=dict(ok=True))
        if path.endswith('/assignments'):
            responses['assignments']=[dict(id=ws,assignment_label=route.request.post_data_json['assignmentLabel'],assignment_key='custom')]
            return route.fulfill(json=responses['assignments'][0])
        if path.endswith('/access'):
            assert route.request.post_data_json['permissions']==['tasks']
            assert route.request.post_data_json['taskActions']==['active']
            assert route.request.post_data_json['assignmentId']==ws
            return route.fulfill(json=dict(username='p-1234567890ab',password='sample-only-test',revision=1))
        if path.endswith('/seen'):
            task['seen']=True
            return route.fulfill(json=dict(ok=True))
        if path.endswith('/password'):
            responses['home'].update(change=False,canMark=True,taskActions=['active'],tasks=[task,dict(task,id='second',title='Arşiv',status='done',seen=True)])
            return route.fulfill(json=dict(ok=True))
    if path.startswith('/api/'):return route.fulfill(json=responses.get(path.split('/')[-1],{}))
    file=(root/(path.strip('/') or 'index.html')).resolve()
    if root not in file.parents or not file.is_file():return route.abort()
    route.fulfill(path=str(file))
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    for width in [1440,390]:
        task.update(seen=False,status='pending',simple=True)
        responses.update(me=member,personnel=[dict(id=ws,first_name='Deneme',surname='Personel')],assignments=[],home=dict(institution='Test',duty='Mutemet',change=True))
        page=browser.new_page(viewport=dict(width=width,height=880),service_workers='block')
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',handle)
        page.add_init_script("sessionStorage.setItem('hm_user',"+json.dumps(json.dumps(member))+");sessionStorage.setItem('hm_access_token','synthetic');localStorage.setItem('hm_install_dismissed','1')")
        page.set_default_timeout(4500)
        page.goto(origin)
        page.get_by_text('Kurum gündemi',exact=True).wait_for()
        page.set_default_timeout(5500)
        responses['tasks']['tasks']=[task,task]
        page.locator('.notification').first.click()
        page.get_by_text('1 geciken görev · İncele').click()
        page.get_by_label('Durum filtresi').wait_for()
        assert page.get_by_label('Durum filtresi').input_value()=='late'
        if width==390:page.locator('.menu-toggle').click()
        page.locator('nav .nav-item').filter(has_text='Bildirimler').first.click()
        group=page.locator('.due-groups')
        group.get_by_text('Geciken · 1').wait_for()
        assert group.locator('.ops-row').count()==1
        responses['tasks']['tasks']=[dict(task,title='Yeni geciken iş',id='20000000-0000-4000-8000-000000000002')]
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        group.get_by_text('Yeni geciken iş').wait_for()
        assert not group.get_by_text('Kontrol işi').count()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        responses['tasks']['tasks']=[dict(task,status='done')]
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        group.wait_for(state='detached')
        if width==390:page.locator('.menu-toggle').click()
        responses['tasks']['tasks']=[dict(task,staff_id=ws),dict(task,id='two',title='Bitti',status='done',staff_id=ws,overdue=False),dict(task,id='three',title='İptal',status='cancelled',overdue=False),dict(task,id='four',title='Onaylı',staff_id='other',staff_name='Başka',staff_seen_at='2026-12-10',overdue=False)]
        page.locator('nav .nav-item').filter(has_text='Görev Merkezi').first.click()
        panel=page.locator('.team-progress')
        panel.get_by_text('Tamamlanma %33',exact=False).wait_for()
        panel.get_by_label('Sorumlu filtresi').select_option(ws)
        panel.get_by_text('Tamamlanma %50',exact=False).wait_for()
        panel.get_by_role('button',name='Onay kaydı yok 1').click()
        assert page.locator('.ops-task').count()==1
        assert 'Kontrol işi' in page.locator('.ops-task').inner_text()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.get_by_text('Filtreleri temizle',exact=True).click()
        assert page.locator('.ops-task').count()==4
        responses['operations']['role']='viewer'
        page.reload()
        page.locator('.ops-task').first.wait_for()
        assert not page.locator('.team-progress').count()
        responses['operations']['role']='owner'
        page.reload()
        page.locator('.team-progress').wait_for()
        if width==390:page.locator('.menu-toggle').click()
        page.locator('nav .nav-item').filter(has_text='Personel').first.click()
        page.locator('button.staff-row').first.click()
        if width==1440:
            page.get_by_text('Görev ata',exact=True).first.click()
            page.locator('.setup-modal select').select_option('custom')
            page.get_by_label('Görev tanımı').fill('Birim sorumlusu')
            page.get_by_text('Görevi kaydet').click()
            page.locator('.duty-chip').wait_for()
        page.get_by_text('Personel hesabı',exact=True).first.click()
        create=page.get_by_text('Kullanıcı adı ve parola oluştur')
        create.wait_for()
        assert create.is_disabled()
        page.get_by_label('Kendisine atanan işler').check()
        if width==390:
            assert create.is_disabled()
            page.get_by_label('Yeni görev tanımı').fill('Birim sorumlusu')
            page.get_by_text('Görevi kaydet ve seç').click()
            page.locator('.access-card select').wait_for()
        page.get_by_label('İşe başla',exact=True).check()
        create.click()
        page.get_by_text('p-1234567890ab').wait_for()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.get_by_text('Kapat',exact=True).last.click()
        assert not page.get_by_text('sample-only-test').count()
        responses['me']=dict(member,staffAccount=True)
        page.reload()
        page.locator('[name=current]').fill('sample-only-test')
        page.locator('[name=password]').fill('different-only-test')
        page.locator('[name=repeat]').fill('different-only-test')
        page.get_by_text('Parolayı değiştir').click()
        page.get_by_text('Görevlerim').wait_for()
        page.get_by_label('Görev ara').fill('İŞİ')
        assert not page.get_by_text('Arşiv').count()
        page.get_by_text('Tamamlanan (0)').click()
        page.get_by_text('Filtreleri temizle').click()
        page.get_by_text('Arşiv').wait_for()
        page.get_by_text('Okunmamış (1)').click()
        page.get_by_text('Okudum').click()
        page.get_by_text('Okunmamış (0)').wait_for()
        page.get_by_text('Filtreleri temizle').click()
        page.locator('.staff-line').filter(has_text='Kontrol işi').get_by_text('Okundu').wait_for()
        assert not page.get_by_text('Tamamla',exact=True).count()
        page.get_by_text('İşe başla',exact=True).click()
        page.get_by_label('İşlem notu').fill('Kontrol başladı')
        page.get_by_text('İşe başla · Onayla').click()
        page.get_by_text('İşlem kaydedildi.').wait_for()
        assert not page.locator('.sidebar').count() and not page.get_by_text('Bütçe özeti').count()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors,errors
        print(width,'manager and employee UI OK')
        page.close()
    browser.close()
