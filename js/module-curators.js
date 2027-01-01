import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, openModal, bindPersonLinks } from './ui-components.js';
import { openPersonFormModal } from './module-persons.js';

const FACULTIES = [
  'Факультет торгівлі та маркетингу',
  'Факультет економіки, менеджменту та психології',
  'Факультет фінансів та обліку',
  'Факультет міжнародної торгівлі та права',
  'Факультет інформаційних технологій',
  'Факультет ресторанно-готельного та туристичного бізнесу'
];

const COURSES = [
  'Бакалавр 2 курс',
  'Бакалавр 3 курс',
  'Бакалавр 4 курс',
  'Магістр 1 курс',
  'Магістр 2 курс'
];

const DEFAULT_SENIOR_CURATOR = 'Ісіков Ярослав Андрійович';

function personName(p) {
  return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—';
}

function statusBadge(flag) {
  return `<span class="status-icon ${flag ? '' : 'off'}">${flag ? '✓' : '–'}</span>`;
}

function formatDateUA(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

async function logAudit(actionType, recordId, newValue) {
  try {
    await insertRow('audit_logs', {
      module_name: 'curator_assignments',
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: DEFAULT_SENIOR_CURATOR,
      kep_signature_used: false
    });
  } catch {
    // Журнал аудиту не блокує основну операцію
  }
}

async function safeFetchTable(table, orderBy = 'id', ascending = false) {
  try {
    const { data, error } = await supabase.from(table).select('*').order(orderBy, { ascending });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

function openDocExportWindow(title, htmlContent, docFileName) {
  const win = window.open('', '_blank', 'width=1024,height=840');
  if (!win) {
    alert('Дозвольте спливаючі вікна у браузері для перегляду та друку документа.');
    return;
  }
  const safeName = docFileName.replace(/[^\w\u0400-\u04FF.-]+/g, '_');
  const toolbar = `
    <div class="no-print" style="position:sticky;top:0;z-index:100;background:#e0f7fa;border-bottom:1px solid #00acc1;padding:8px 14px;display:flex;gap:8px;justify-content:flex-end;font-family:Roboto,Arial,sans-serif;">
      <button type="button" onclick="window.print()" style="background:#00bcd4;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ДРУКУВАТИ / ЗБЕРЕГТИ PDF</button>
      <button type="button" id="btn-export-doc" style="background:#00acc1;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАВАНТАЖИТИ .DOC</button>
      <button type="button" onclick="window.close()" style="background:#757575;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАКРИТИ</button>
    </div>`;
  const script = `
    <script>
      document.getElementById('btn-export-doc').addEventListener('click', function () {
        var clone = document.documentElement.cloneNode(true);
        var tb = clone.querySelector('.no-print');
        if (tb) tb.remove();
        var sc = clone.querySelectorAll('script');
        sc.forEach(function (s) { s.remove(); });
        var docHtml = '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' + clone.innerHTML + '</html>';
        var blob = new Blob(['\\ufeff', docHtml], { type: 'application/msword;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = '${safeName}.doc';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    <\/script>`;

  const finalHtml = htmlContent
    .replace('<body>', `<body>${toolbar}`)
    .replace('</body>', `${script}</body>`);

  win.document.open();
  win.document.write(finalHtml);
  win.document.close();
  win.document.title = title;
}

/**
 * Підмодуль 1. «Закріплення кураторів за навчальними групами» (#curators)
 */
export async function renderCuratorsModule(workspace) {
  const pageTitle = 'Закріплення кураторів груп';
  let assignments = [];
  let groups = [];
  let students = [];
  let persons = [];
  let categories = [];

  let searchQuery = '';
  let groupFilter = 'ALL'; // ALL | WITHOUT | WITH
  let selectedCuratorKey = null;

  async function loadData() {
    const [aData, gData, sRes, pRes, cRes] = await Promise.all([
      safeFetchTable('curator_assignments', 'id', false),
      safeFetchTable('study_groups', 'group_code', true),
      supabase.from('students_pv').select('id, person_id, group_code, status, actual_attendance_started'),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('ref_project_categories').select('*').order('code')
    ]);
    assignments = aData;
    groups = gData;
    students = sRes.data || [];
    persons = pRes.data || [];
    categories = cRes.data || [];
  }

  function getCuratorKey(rec) {
    if (rec.person_id) return `p:${rec.person_id}`;
    return `n:${String(rec.curator_full_name || '').trim().toLowerCase()}`;
  }

  function getActiveAssignmentForGroup(groupCode) {
    return assignments.find(a => a.group_code === groupCode && a.is_active === true) || null;
  }

  function getGroupStudents(groupCode) {
    return students.filter(s => s.status === 'Навчається' && s.group_code === groupCode);
  }

  /**
   * Агрегований список унікальних активних наставників із кадрового резерву
   * та активних закріплень за групами.
   */
  function buildActiveCuratorsRoster() {
    const map = new Map();
    for (const rec of assignments) {
      if (rec.is_active !== true) continue;
      const key = getCuratorKey(rec);
      if (!map.has(key)) {
        map.set(key, {
          key,
          reserveRecord: null,
          profile: rec,
          activeAssignments: [],
          groupCodes: []
        });
      }
      const entry = map.get(key);
      if (!rec.group_code) {
        entry.reserveRecord = rec;
        entry.profile = rec;
      } else {
        entry.activeAssignments.push(rec);
        if (!entry.groupCodes.includes(rec.group_code)) {
          entry.groupCodes.push(rec.group_code);
        }
        if (!entry.reserveRecord) {
          entry.profile = rec;
        }
      }
    }

    // Розрахунок навантаження для кожного куратора
    const list = [...map.values()].map(entry => {
      const myStudents = students.filter(
        s => s.status === 'Навчається' && entry.groupCodes.includes(s.group_code)
      );
      const pendingControl = myStudents.filter(s => s.actual_attendance_started !== true).length;
      const isOverloaded = entry.groupCodes.length > 2 || myStudents.length > 50;
      return {
        ...entry,
        groupsCount: entry.groupCodes.length,
        studentsCount: myStudents.length,
        pendingControl,
        isOverloaded
      };
    });

    // Сортування: старший куратор зверху, далі за ПІБ
    list.sort((a, b) => {
      const aName = a.profile.curator_full_name || '';
      const bName = b.profile.curator_full_name || '';
      if (aName === DEFAULT_SENIOR_CURATOR && bName !== DEFAULT_SENIOR_CURATOR) return -1;
      if (bName === DEFAULT_SENIOR_CURATOR && aName !== DEFAULT_SENIOR_CURATOR) return 1;
      return aName.localeCompare(bName, 'uk');
    });

    return list;
  }

  /**
   * Модальне вікно «Картка куратора» (створення / редагування наставника)
   */
  function openCuratorFormModal(editEntry = null, draftState = null) {
    const base = draftState || editEntry?.profile || {};
    const isEdit = Boolean(editEntry);
    const today = new Date().toISOString().slice(0, 10);

    const pOptions = persons.map(p =>
      `<option value="${escapeHtml(p.id)}" ${Number(base.person_id) === Number(p.id) ? 'selected' : ''}>[${p.id}] ${escapeHtml(personName(p))} (${escapeHtml(p.rnokpp || p.id_doc_number || '')})</option>`
    ).join('');

    const facultyListOptions = FACULTIES.map(f => `<option value="${escapeHtml(f)}">`).join('');
    const courseOptions = COURSES.map(c =>
      `<option value="${escapeHtml(c)}" ${base.curator_course === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
    ).join('');

    const modal = openModal({
      title: isEdit
        ? `Редагування картки куратора — ${base.curator_full_name || ''}`
        : 'Додати куратора (старшокурсника)',
      primaryBtnText: 'ЗБЕРЕГТИ',
      wide: true,
      bodyHtml: `
        <div class="inline-actions">
          <button type="button" class="btn small secondary" id="btn-cur-new-person">+ Створити нову картку ФО</button>
        </div>
        <div class="card-section">
          <div class="card-section-title">1. Прив'язка до фізичної особи</div>
          <div class="card-section-body form-grid">
            <label class="field">Фізична особа (пошук за ПІБ / РНОКПП)
              <select name="person_id">
                <option value="">— оберіть фізичну особу —</option>
                ${pOptions}
              </select>
            </label>
            <label class="field">ПІБ куратора *
              <input name="curator_full_name" value="${escapeHtml(base.curator_full_name || '')}" placeholder="Прізвище Ім'я По батькові">
            </label>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Атрибути старшокурсника та призначення</div>
          <div class="card-section-body form-grid">
            <label class="field">Факультет / Інститут *
              <input name="curator_faculty" list="dtue-faculties" value="${escapeHtml(base.curator_faculty || '')}" placeholder="Оберіть або введіть факультет">
              <datalist id="dtue-faculties">${facultyListOptions}</datalist>
            </label>
            <label class="field">Академічна група старшокурсника *
              <input name="curator_group" value="${escapeHtml(base.curator_group || '')}" placeholder="Наприклад: ФТМ 3-5">
            </label>
            <label class="field">Курс / Рівень освіти *
              <select name="curator_course">${courseOptions}</select>
            </label>
            <label class="field">Контактний телефон *
              <input name="curator_phone" value="${escapeHtml(base.curator_phone || '')}" placeholder="+380...">
            </label>
            <label class="field">Номер розпорядження про призначення *
              <input name="order_number" value="${escapeHtml(base.order_number || '')}" placeholder="Наприклад: 14-Р/ПВ">
            </label>
            <label class="field">Дата розпорядження *
              <input type="date" name="order_date" value="${escapeHtml(base.order_date || today)}">
            </label>
            <label class="field">Старший куратор ПВ
              <input name="senior_curator" value="${escapeHtml(base.senior_curator || DEFAULT_SENIOR_CURATOR)}">
            </label>
          </div>
        </div>
        <p class="error" id="cur-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#cur-form-error');
        const person_id = val('person_id') ? Number(val('person_id')) : null;
        const curator_full_name = val('curator_full_name');
        const curator_faculty = val('curator_faculty');
        const curator_group = val('curator_group');
        const curator_course = val('curator_course');
        const curator_phone = val('curator_phone');
        const order_number = val('order_number');
        const order_date = val('order_date');
        const senior_curator = val('senior_curator') || DEFAULT_SENIOR_CURATOR;

        if (!curator_full_name || !curator_faculty || !curator_group || !curator_course || !curator_phone || !order_number || !order_date) {
          errEl.textContent = 'Заповніть усі обов’язкові поля (позначені *).';
          return false;
        }

        const payload = {
          person_id,
          curator_full_name,
          curator_faculty,
          curator_group,
          curator_course,
          curator_phone,
          order_number,
          order_date,
          senior_curator
        };

        if (isEdit) {
          const targetIds = new Set();
          if (editEntry.reserveRecord) targetIds.add(editEntry.reserveRecord.id);
          for (const rec of editEntry.activeAssignments) targetIds.add(rec.id);
          for (const id of targetIds) {
            await updateRow('curator_assignments', id, payload);
          }
          await logAudit('UPDATE_CURATOR', editEntry.profile.id, `Оновлено картку куратора: ${curator_full_name} (${curator_group})`);
        } else {
          const created = await insertRow('curator_assignments', {
            ...payload,
            group_code: null,
            assigned_date: order_date,
            is_active: true
          });
          await logAudit('CREATE_CURATOR', created.id, `Додано куратора до резерву: ${curator_full_name} (${curator_faculty}, ${curator_group})`);
        }

        await loadData();
        draw();
      }
    });

    const personSel = modal.querySelector('[name="person_id"]');
    const nameInp = modal.querySelector('[name="curator_full_name"]');
    const phoneInp = modal.querySelector('[name="curator_phone"]');

    personSel.addEventListener('change', () => {
      const p = persons.find(x => String(x.id) === personSel.value);
      if (!p) return;
      nameInp.value = personName(p);
      if (p.phone) phoneInp.value = p.phone;
    });

    modal.querySelector('#btn-cur-new-person').addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const val = name => modal.querySelector(`[name="${name}"]`)?.value.trim() || '';
      const savedDraft = {
        person_id: val('person_id'),
        curator_full_name: val('curator_full_name'),
        curator_faculty: val('curator_faculty'),
        curator_group: val('curator_group'),
        curator_course: val('curator_course'),
        curator_phone: val('curator_phone'),
        order_number: val('order_number'),
        order_date: val('order_date'),
        senior_curator: val('senior_curator')
      };
      modal.remove();
      openPersonFormModal({
        row: null,
        categories,
        onSaved: async newPerson => {
          await loadData();
          savedDraft.person_id = newPerson.id;
          savedDraft.curator_full_name = personName(newPerson);
          if (newPerson.phone) savedDraft.curator_phone = newPerson.phone;
          openCuratorFormModal(editEntry, savedDraft);
        }
      });
    });
  }

  /**
   * Модальне вікно закріплення / перепризначення куратора за групою
   * з форматно-логічними контролями навантаження та збереженням історії.
   */
  function openAssignCuratorToGroupModal(group) {
    const roster = buildActiveCuratorsRoster();
    if (roster.length === 0) {
      alert('Кадровий склад кураторів порожній. Спершу додайте куратора (старшокурсника).');
      return;
    }

    const currentActive = getActiveAssignmentForGroup(group.group_code);
    const defaultKey = selectedCuratorKey && roster.some(c => c.key === selectedCuratorKey)
      ? selectedCuratorKey
      : roster[0].key;
    const today = new Date().toISOString().slice(0, 10);

    const optionsHtml = roster.map(c =>
      `<option value="${escapeHtml(c.key)}" ${c.key === defaultKey ? 'selected' : ''}>${escapeHtml(c.profile.curator_full_name)} — ${escapeHtml(c.profile.curator_group || '')} (груп: ${c.groupsCount}, слухачів: ${c.studentsCount})</option>`
    ).join('');

    openModal({
      title: currentActive
        ? `Перепризначити куратора для групи ${group.group_code}`
        : `Закріпити куратора за групою ${group.group_code}`,
      primaryBtnText: 'ПІДТВЕРДИТИ',
      bodyHtml: `
        ${currentActive ? `
          <div class="warn-note">
            Чинний куратор: <b>${escapeHtml(currentActive.curator_full_name)}</b> (з ${escapeHtml(formatDateUA(currentActive.assigned_date))}).<br>
            Попередній запис буде закрито датою початку повноважень нового куратора (історія зберігається).
          </div>
        ` : ''}
        <label class="field">Оберіть куратора *
          <select name="curator_key">${optionsHtml}</select>
        </label>
        <div class="form-grid">
          <label class="field">Номер розпорядження *
            <input name="order_number" placeholder="Наприклад: 22-Р/ПВ">
          </label>
          <label class="field">Дата розпорядження *
            <input type="date" name="order_date" value="${today}">
          </label>
        </div>
        <label class="field">Дата початку повноважень *
          <input type="date" name="assigned_date" value="${today}">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const key = m.querySelector('[name="curator_key"]').value;
        const order_number = m.querySelector('[name="order_number"]').value.trim();
        const order_date = m.querySelector('[name="order_date"]').value;
        const assigned_date = m.querySelector('[name="assigned_date"]').value;
        const errEl = m.querySelector('.error');

        if (!key || !order_number || !order_date || !assigned_date) {
          errEl.textContent = 'Заповніть усі обов’язкові поля.';
          return false;
        }

        const candidate = roster.find(c => c.key === key);
        if (!candidate) return false;

        if (currentActive && getCuratorKey(currentActive) === candidate.key) {
          errEl.textContent = 'Цей куратор уже закріплений за обраною групою.';
          return false;
        }

        const groupStuCount = getGroupStudents(group.group_code).length;
        const nextGroupsCount = candidate.groupsCount + 1;
        const nextStudentsCount = candidate.studentsCount + groupStuCount;

        const executeAssignment = async () => {
          // Закриття старого запису без видалення (історія замін)
          if (currentActive) {
            await updateRow('curator_assignments', currentActive.id, {
              is_active: false,
              end_date: assigned_date
            });
            await logAudit('CLOSE_CURATOR_ASSIGNMENT', currentActive.id, `Завершено повноваження ${currentActive.curator_full_name} у групі ${group.group_code} (${assigned_date})`);
          }

          const prof = candidate.profile;
          const created = await insertRow('curator_assignments', {
            person_id: prof.person_id || null,
            curator_full_name: prof.curator_full_name,
            curator_faculty: prof.curator_faculty || null,
            curator_group: prof.curator_group || null,
            curator_course: prof.curator_course || null,
            curator_phone: prof.curator_phone || null,
            senior_curator: prof.senior_curator || DEFAULT_SENIOR_CURATOR,
            group_code: group.group_code,
            assigned_date,
            order_number,
            order_date,
            is_active: true
          });
          await logAudit('ASSIGN_CURATOR', created.id, `Закріплено куратора ${prof.curator_full_name} за групою ${group.group_code} (розпорядження № ${order_number})`);
          await loadData();
          draw();
        };

        // 1. Контроль навантаження куратора (> 2 груп або > 50 слухачів)
        if (nextGroupsCount > 2 || nextStudentsCount > 50) {
          setTimeout(() => {
            openModal({
              title: 'Попередження: перевищення норми навантаження',
              primaryBtnText: 'ПІДТВЕРДИТИ ПРИЗНАЧЕННЯ',
              bodyHtml: `
                <div class="ed-notice-warn">
                  Попередження: за куратором <b>${escapeHtml(candidate.profile.curator_full_name)}</b> уже закріплено <b>${candidate.groupsCount}</b> груп (<b>${candidate.studentsCount}</b> слухачів).<br>
                  Призначення цієї групи перевищить рекомендовану норму навантаження (2 групи / 50 слухачів).<br>
                  Підтвердити призначення?
                </div>
              `,
              async onPrimaryClick() {
                await executeAssignment();
              }
            });
          }, 0);
          return true;
        }

        await executeAssignment();
      }
    });
  }

  /**
   * Хронологія кураторів конкретної групи
   */
  function openGroupHistoryModal(group) {
    const records = assignments
      .filter(a => a.group_code === group.group_code)
      .sort((a, b) => Number(b.id) - Number(a.id));

    const rowsHtml = records.map(r => `
      <tr>
        <td>${statusBadge(r.is_active === true)}${r.is_active ? 'Чинний' : 'Архів'}</td>
        <td><b>${escapeHtml(r.curator_full_name || '—')}</b></td>
        <td>${escapeHtml(r.curator_faculty || '—')} / ${escapeHtml(r.curator_group || '—')}</td>
        <td>${escapeHtml(formatDateUA(r.assigned_date))}</td>
        <td>${escapeHtml(r.end_date ? formatDateUA(r.end_date) : 'по т.ч.')}</td>
        <td>${escapeHtml(r.order_number ? `№ ${r.order_number} від ${formatDateUA(r.order_date)}` : '—')}</td>
      </tr>`).join('') || '<tr><td colspan="6">Записів про призначення кураторів для цієї групи ще немає</td></tr>';

    openModal({
      title: `Хронологія кураторів групи ${group.group_code}`,
      primaryBtnText: 'ЗАКРИТИ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">Історія призначень та замін (${records.length})</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>Статус</th><th>ПІБ куратора</th><th>Факультет / Група</th><th>З дати</th><th>По дату</th><th>Розпорядження</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `
    });
  }

  /**
   * Повний реєстр історії призначень та замін + друк зведеної відомості кураторів (A4)
   */
  function openAllHistoryModal() {
    const assignedRecords = assignments
      .filter(a => Boolean(a.group_code))
      .sort((a, b) => Number(b.id) - Number(a.id));

    const rowsHtml = assignedRecords.map(r => `
      <tr>
        <td>${statusBadge(r.is_active === true)}${r.is_active ? 'Чинний' : 'Архів'}</td>
        <td><b>${escapeHtml(r.group_code)}</b></td>
        <td>${escapeHtml(r.curator_full_name || '—')}</td>
        <td>${escapeHtml(r.curator_faculty || '—')}</td>
        <td>${escapeHtml(r.curator_group || '—')}</td>
        <td>${escapeHtml(formatDateUA(r.assigned_date))} — ${escapeHtml(r.end_date ? formatDateUA(r.end_date) : 'по т.ч.')}</td>
        <td>${escapeHtml(r.order_number ? `№ ${r.order_number} від ${formatDateUA(r.order_date)}` : '—')}</td>
      </tr>`).join('') || '<tr><td colspan="7">Записи про призначення кураторів відсутні</td></tr>';

    openModal({
      title: 'Історія призначень та замін кураторів',
      primaryBtnText: 'ДРУК ВІДОМОСТІ (А4)',
      wide: true,
      bodyHtml: `
        <div class="info-note">Усього записів закріплень (активних та архівних): <b>${assignedRecords.length}</b>.</div>
        <div class="card-section">
          <div class="card-section-body">
            <table>
              <thead><tr><th>Статус</th><th>Група ПВ</th><th>ПІБ куратора</th><th>Факультет</th><th>Акад. група</th><th>Період</th><th>Розпорядження</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `,
      onPrimaryClick() {
        printCuratorsSummary();
        return false;
      }
    });
  }

  function printCuratorsSummary() {
    const rowsHtml = groups.map((g, idx) => {
      const active = getActiveAssignmentForGroup(g.group_code);
      const stuCount = getGroupStudents(g.group_code).length;
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><b>${escapeHtml(g.group_code)}</b></td>
          <td style="text-align:center;">${escapeHtml(g.study_form || '—')}</td>
          <td style="text-align:center;">${stuCount}</td>
          <td>${escapeHtml(active?.curator_full_name || '— не призначено')}</td>
          <td>${escapeHtml(active ? `${active.curator_faculty || ''}, ${active.curator_group || ''}` : '—')}</td>
          <td>${escapeHtml(active?.curator_phone || '—')}</td>
          <td>${escapeHtml(active?.order_number ? `№ ${active.order_number} від ${formatDateUA(active.order_date)}` : '—')}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="8" style="text-align:center;">Навчальні групи відсутні</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Зведена відомість кураторів ПВ</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: "Times New Roman", serif; font-size: 10pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 12px; line-height: 1.3; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 8px 0 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; }
    th { background: #f2f2f2; text-align: center; }
    .signs { margin-top: 26px; display: flex; justify-content: space-between; font-size: 10.5pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведена відомість закріплення кураторів за навчальними групами</h2>
    <div style="margin-bottom:8px;"><b>Дата формування:</b> ${escapeHtml(formatDateUA(new Date().toISOString()))} &nbsp;|&nbsp; <b>Всього груп:</b> ${groups.length}</div>
    <table>
      <thead>
        <tr>
          <th>№</th>
          <th>Група ПВ</th>
          <th>Форма</th>
          <th>Слухачів</th>
          <th>ПІБ куратора</th>
          <th>Факультет, акад. група</th>
          <th>Телефон</th>
          <th>Розпорядження</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="signs">
      <div>Завідувач підготовчого відділення ______________ / ________________ /</div>
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow('Зведена відомість кураторів ПВ', html, `Відомість_кураторів_ПВ_${formatDateUA(new Date().toISOString())}`);
  }

  function draw() {
    const roster = buildActiveCuratorsRoster();
    const groupsWithoutCurator = groups.filter(g => !getActiveAssignmentForGroup(g.group_code));
    const q = searchQuery.trim().toLowerCase();

    const filteredRoster = roster.filter(c => {
      if (!q) return true;
      const hay = `${c.profile.curator_full_name || ''} ${c.profile.curator_faculty || ''} ${c.profile.curator_group || ''} ${c.groupCodes.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    const filteredGroups = groups.filter(g => {
      const active = getActiveAssignmentForGroup(g.group_code);
      if (groupFilter === 'WITHOUT' && active) return false;
      if (groupFilter === 'WITH' && !active) return false;
      if (q) {
        const hay = `${g.group_code} ${g.group_name || ''} ${g.elective_subject || ''} ${active?.curator_full_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    // Верхня панель інструментів (.sg-toolbar)
    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <input type="text" id="cur-search" placeholder="Пошук за ПІБ, факультетом, акад. групою або групою ПВ..." value="${escapeHtml(searchQuery)}">
        <label>Фільтр груп:
          <select id="cur-group-filter">
            <option value="ALL" ${groupFilter === 'ALL' ? 'selected' : ''}>Усі групи ПВ</option>
            <option value="WITHOUT" ${groupFilter === 'WITHOUT' ? 'selected' : ''}>Без куратора</option>
            <option value="WITH" ${groupFilter === 'WITH' ? 'selected' : ''}>Із закріпленим куратором</option>
          </select>
        </label>
        <span class="sg-counter">
          Активних кураторів: <b>${roster.length}</b> &nbsp;|&nbsp; Груп без куратора: <b class="${groupsWithoutCurator.length > 0 ? 'badge-invalid' : 'badge-valid'}">${groupsWithoutCurator.length}</b>
        </span>
      </div>
      <div class="sg-actions">
        <button type="button" class="btn small" id="btn-cur-add">+ ДОДАТИ КУРАТОРА (СТАРШОКУРСНИКА)</button>
        <button type="button" class="btn small secondary" id="btn-cur-history">ІСТОРІЯ ПРИЗНАЧЕНЬ ТА ЗАМІН</button>
      </div>
    `;

    // Двопанельний робочий стіл (.sg-split)
    const split = document.createElement('div');
    split.className = 'sg-split';

    const leftHtml = filteredRoster.map(c => {
      const prof = c.profile;
      const isSelected = selectedCuratorKey === c.key;
      const nameHtml = prof.person_id
        ? `<button type="button" class="person-link" data-person-id="${escapeHtml(prof.person_id)}">${escapeHtml(prof.curator_full_name)}</button>`
        : `<b>${escapeHtml(prof.curator_full_name || '—')}</b>`;

      return `
        <div class="sg-stu-row ${isSelected ? 'selected' : ''}" data-cur-key="${escapeHtml(c.key)}" style="cursor:pointer;">
          <div class="sg-stu-info">
            <div class="sg-stu-name">
              <span>${nameHtml}</span>
              <span class="${c.isOverloaded ? 'badge-pending' : 'badge-valid'}">${c.isOverloaded ? 'Підвищене навантаження' : 'Норма'}</span>
            </div>
            <div class="sg-stu-badges" style="margin-bottom:3px;">
              <span class="sg-tag">${escapeHtml(prof.curator_faculty || '—')} • ${escapeHtml(prof.curator_group || '—')} • ${escapeHtml(prof.curator_course || '—')}</span>
            </div>
            <div style="font-size:11px;color:#424242;margin-bottom:3px;">
              Тел.: ${escapeHtml(prof.curator_phone || '—')} | Розпорядження: ${escapeHtml(prof.order_number ? `№ ${prof.order_number} від ${formatDateUA(prof.order_date)}` : '—')}
            </div>
            <div style="font-size:11px;color:#424242;margin-bottom:4px;">
              Закріплено груп: <b>${c.groupsCount}</b>${c.groupCodes.length ? ` (${escapeHtml(c.groupCodes.join(', '))})` : ''} |
              Підопічних слухачів: <b>${c.studentsCount}</b> |
              Контроль 10 дн.: <b class="${c.pendingControl > 0 ? 'badge-invalid' : 'badge-valid'}">${c.pendingControl}</b>
            </div>
            <div style="display:flex;gap:4px;">
              <button type="button" class="btn small secondary btn-cur-edit" data-cur-key="${escapeHtml(c.key)}">РЕД.</button>
              <button type="button" class="btn small secondary btn-cur-deactivate" data-cur-key="${escapeHtml(c.key)}">ЗНЯТИ З РЕЗЕРВУ</button>
            </div>
          </div>
        </div>`;
    }).join('') || '<div class="info-note" style="margin:8px;">Кураторів за запитом не знайдено.</div>';

    const rightHtml = filteredGroups.map(g => {
      const active = getActiveAssignmentForGroup(g.group_code);
      const gStudents = getGroupStudents(g.group_code);
      const pendingCount = gStudents.filter(s => s.actual_attendance_started !== true).length;

      const curatorInfoHtml = active
        ? `
          <div style="margin-top:4px;font-size:12px;">
            <span class="badge-valid">✓ Куратор закріплений:</span>
            ${active.person_id
              ? `<button type="button" class="person-link" data-person-id="${escapeHtml(active.person_id)}">${escapeHtml(active.curator_full_name)}</button>`
              : `<b>${escapeHtml(active.curator_full_name || '—')}</b>`}
            <div style="font-size:11px;color:#424242;">
              ${escapeHtml(active.curator_faculty || '—')} • ${escapeHtml(active.curator_group || '—')} • ${escapeHtml(active.curator_course || '—')} |
              Тел.: ${escapeHtml(active.curator_phone || '—')} |
              З ${escapeHtml(formatDateUA(active.assigned_date))}, розп. № ${escapeHtml(active.order_number || '—')}
            </div>
          </div>`
        : `<div style="margin-top:4px;"><span class="badge-invalid">Без куратора</span></div>`;

      return `
        <div class="sg-group-card">
          <div class="sg-group-head">
            <div class="sg-group-title">
              <b>${escapeHtml(g.group_code)}</b> — ${escapeHtml(g.group_name || '')}
            </div>
            <div class="sg-group-meta">
              <span><b>Форма:</b> ${escapeHtml(g.study_form || '—')}</span> |
              <span><b>4-й предмет:</b> ${escapeHtml(g.elective_subject || '—')}</span> |
              <span><b>Слухачів:</b> ${gStudents.length} / ${escapeHtml(g.max_students || 25)} (на 10-дн. контролі: <b class="${pendingCount > 0 ? 'badge-pending' : ''}">${pendingCount}</b>)</span>
            </div>
            ${curatorInfoHtml}
          </div>
          <div class="sg-group-actions">
            <button type="button" class="btn small btn-cur-assign" data-group-code="${escapeHtml(g.group_code)}">
              ${active ? 'ПЕРЕПРИЗНАЧИТИ КУРАТОРА' : 'ЗАКРІПИТИ ЗА ГРУПОЮ'}
            </button>
            <button type="button" class="btn small secondary btn-cur-group-hist" data-group-code="${escapeHtml(g.group_code)}">ХРОНОЛОГІЯ КУРАТОРІВ</button>
            <span class="spacer"></span>
            <button type="button" class="btn-actions btn-cur-open-journal" data-group-code="${escapeHtml(g.group_code)}">Відкрити журнал групи →</button>
          </div>
        </div>`;
    }).join('') || '<div class="info-note" style="margin:8px;">Навчальних груп за обраним фільтром не знайдено.</div>';

    split.innerHTML = `
      <div class="sg-panel sg-left">
        <div class="sg-panel-head">
          <span>Кадровий склад кураторів ПВ (${filteredRoster.length})</span>
        </div>
        <div class="sg-panel-body">${leftHtml}</div>
      </div>
      <div class="sg-panel sg-right">
        <div class="sg-panel-head">
          <span>Навчальні групи ПВ та статус кураторського супроводу (${filteredGroups.length})</span>
        </div>
        <div class="sg-panel-body">${rightHtml}</div>
      </div>
    `;

    workspace.replaceChildren(titleEl, toolbar, split);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    // Події верхньої панелі
    const searchInp = toolbar.querySelector('#cur-search');
    searchInp.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = searchInp.selectionStart;
      draw();
      const next = workspace.querySelector('#cur-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
    toolbar.querySelector('#cur-group-filter').addEventListener('change', e => {
      groupFilter = e.target.value;
      draw();
    });
    toolbar.querySelector('#btn-cur-add').addEventListener('click', () => openCuratorFormModal());
    toolbar.querySelector('#btn-cur-history').addEventListener('click', () => openAllHistoryModal());

    // Події лівої панелі
    split.querySelectorAll('.sg-stu-row[data-cur-key]').forEach(rowEl => {
      rowEl.addEventListener('click', e => {
        if (e.target.closest('button')) return;
        selectedCuratorKey = rowEl.dataset.curKey;
        draw();
      });
    });

    split.querySelectorAll('.btn-cur-edit').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const entry = roster.find(c => c.key === btn.dataset.curKey);
        if (entry) openCuratorFormModal(entry);
      });
    });

    split.querySelectorAll('.btn-cur-deactivate').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const entry = roster.find(c => c.key === btn.dataset.curKey);
        if (!entry) return;
        if (entry.groupsCount > 0) {
          alert(`Заборонено зняття з резерву: за куратором «${entry.profile.curator_full_name}» закріплено активні групи (${entry.groupCodes.join(', ')}). Спершу перепризначте куратора в цих групах.`);
          return;
        }
        openModal({
          title: 'Зняття куратора з резерву',
          primaryBtnText: 'ПІДТВЕРДИТИ',
          bodyHtml: `<p>Перевести куратора <b>${escapeHtml(entry.profile.curator_full_name)}</b> у неактивний статус (<code>is_active = false</code>)?</p>`,
          async onPrimaryClick() {
            if (entry.reserveRecord) {
              await updateRow('curator_assignments', entry.reserveRecord.id, {
                is_active: false,
                end_date: new Date().toISOString().slice(0, 10)
              });
              await logAudit('DEACTIVATE_CURATOR', entry.reserveRecord.id, `Знято з резерву куратора: ${entry.profile.curator_full_name}`);
            }
            if (selectedCuratorKey === entry.key) selectedCuratorKey = null;
            await loadData();
            draw();
          }
        });
      });
    });

    // Події правої панелі
    split.querySelectorAll('.btn-cur-assign').forEach(btn => {
      btn.addEventListener('click', () => {
        const g = groups.find(x => x.group_code === btn.dataset.groupCode);
        if (g) openAssignCuratorToGroupModal(g);
      });
    });

    split.querySelectorAll('.btn-cur-group-hist').forEach(btn => {
      btn.addEventListener('click', () => {
        const g = groups.find(x => x.group_code === btn.dataset.groupCode);
        if (g) openGroupHistoryModal(g);
      });
    });

    split.querySelectorAll('.btn-cur-open-journal').forEach(btn => {
      btn.addEventListener('click', () => {
        sessionStorage.setItem('selected_journal_group', btn.dataset.groupCode);
        window.location.hash = '#journal';
      });
    });
  }

  await loadData();
  draw();
}

/**
 * Базова заглушка для маршруту #journal (буде деталізовано наступним кроком).
 */
export async function renderJournalModule(workspace) {
  const selectedGroup = sessionStorage.getItem('selected_journal_group') || '— не обрано';
  workspace.innerHTML = `
    <h2 class="page-title">Журнал відвідуваності та успішності</h2>
    <div class="info-note" style="margin:6px 0;">
      Обрана група: <b>${escapeHtml(selectedGroup)}</b>. Модуль журналу перебуває на етапі підключення.
    </div>
  `;
}
