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
const BASE_SUBJECTS = ['Українська мова', 'Математика', 'Історія України'];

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

function formatShortDateUA(isoDate) {
  if (!isoDate) return '—';
  const parts = String(isoDate).split('-');
  if (parts.length === 3) return `${parts[2]}.${parts[1]}`;
  return formatDateUA(isoDate);
}

function calcDaysSince(dateStr) {
  if (!dateStr) return 0;
  const start = new Date(dateStr);
  if (Number.isNaN(start.getTime())) return 0;
  start.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.max(0, Math.floor((now - start) / 86400000));
}

function formatAppSubject(app) {
  if (!app || !app.elective_subject) return '';
  if (app.elective_subject === 'Іноземна мова' && app.elective_lang_detail) {
    return `${app.elective_subject} (${app.elective_lang_detail})`;
  }
  return app.elective_subject;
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

async function addStatusHistory(payload) {
  try {
    await insertRow('student_status_history', {
      student_id: payload.student_id,
      status: payload.status,
      event_date: payload.event_date || new Date().toISOString().slice(0, 10),
      order_number: payload.order_number || null,
      order_date: payload.order_date || null,
      reason: payload.reason || null,
      notes: payload.notes || null,
      created_by: DEFAULT_SENIOR_CURATOR
    });
  } catch {
    // Журнал історії статусів не блокує основну операцію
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
  let groupFilter = 'ALL';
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

    list.sort((a, b) => {
      const aName = a.profile.curator_full_name || '';
      const bName = b.profile.curator_full_name || '';
      if (aName === DEFAULT_SENIOR_CURATOR && bName !== DEFAULT_SENIOR_CURATOR) return -1;
      if (bName === DEFAULT_SENIOR_CURATOR && aName !== DEFAULT_SENIOR_CURATOR) return 1;
      return aName.localeCompare(bName, 'uk');
    });

    return list;
  }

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
 * Підмодуль 2. «Графік чергувань та кураторських годин» (#curator-schedule)
 */
export async function renderCuratorScheduleModule(workspace) {
  const pageTitle = 'Графік чергувань та кураторських годин';

  const UA_MONTHS = [
    'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
    'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'
  ];

  const UA_WEEKDAYS_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const WEEKDAY_OPTIONS = [
    { val: 1, label: 'Понеділок' },
    { val: 2, label: 'Вівторок' },
    { val: 3, label: 'Середа' },
    { val: 4, label: 'Четвер' },
    { val: 5, label: 'П’ятниця' }
  ];

  const now = new Date();
  let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let activityFilter = 'ALL';

  let assignments = [];
  let groups = [];
  let students = [];
  let apps = [];
  let scheduleRows = [];

  function getCuratorKey(rec) {
    if (rec.person_id) return `p:${rec.person_id}`;
    return `n:${String(rec.curator_full_name || '').trim().toLowerCase()}`;
  }

  function getMonthMeta(ym) {
    const [yStr, mStr] = String(ym || '2027-03').split('-');
    const year = Number(yStr) || now.getFullYear();
    const month = Number(mStr) || (now.getMonth() + 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    const days = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month - 1, d);
      const dow = dt.getDay();
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({
        day: d,
        dayStr: String(d).padStart(2, '0'),
        iso,
        dow,
        dowLabel: UA_WEEKDAYS_SHORT[dow],
        isWeekend: dow === 0 || dow === 6
      });
    }
    return {
      year,
      month,
      monthName: UA_MONTHS[month - 1] || '',
      firstIso: `${year}-${String(month).padStart(2, '0')}-01`,
      lastIso: `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`,
      days
    };
  }

  function getBadgeClass(code) {
    if (code === 'ПК') return 'sched-badge-pk';
    if (code === 'КГ') return 'sched-badge-kg';
    if (code === 'ГР') return 'sched-badge-gr';
    if (code === 'В') return 'sched-badge-v';
    return '';
  }

  function getDefaultHours(code) {
    if (code === 'ПК') return 4;
    if (code === 'КГ') return 1.5;
    if (code === 'ГР') return 2;
    return 0;
  }

  async function loadData() {
    const meta = getMonthMeta(selectedMonth);
    const [aData, gData, sRes, appRes, schedRes] = await Promise.all([
      safeFetchTable('curator_assignments', 'id', false),
      safeFetchTable('study_groups', 'group_code', true),
      supabase.from('students_pv').select('id, application_id, group_code, status'),
      supabase.from('applications').select('id, needs_dormitory'),
      supabase
        .from('curator_schedule')
        .select('*')
        .gte('work_date', meta.firstIso)
        .lte('work_date', meta.lastIso)
    ]);

    assignments = aData;
    groups = gData;
    students = sRes.data || [];
    apps = appRes.data || [];
    scheduleRows = schedRes.error ? [] : (schedRes.data || []);
  }

  function buildActiveCuratorsRoster() {
    const map = new Map();
    for (const rec of assignments) {
      if (rec.is_active !== true) continue;
      const key = getCuratorKey(rec);
      if (!map.has(key)) {
        map.set(key, { key, profile: rec, groupCodes: [] });
      }
      const entry = map.get(key);
      if (!rec.group_code) {
        entry.profile = rec;
      } else if (!entry.groupCodes.includes(rec.group_code)) {
        entry.groupCodes.push(rec.group_code);
      }
    }

    const list = [...map.values()];
    list.sort((a, b) => {
      const aName = a.profile.curator_full_name || '';
      const bName = b.profile.curator_full_name || '';
      if (aName === DEFAULT_SENIOR_CURATOR && bName !== DEFAULT_SENIOR_CURATOR) return -1;
      if (bName === DEFAULT_SENIOR_CURATOR && aName !== DEFAULT_SENIOR_CURATOR) return 1;
      return aName.localeCompare(bName, 'uk');
    });
    return list;
  }

  function findSlot(curatorKey, workDate) {
    return scheduleRows.find(r => r.curator_key === curatorKey && r.work_date === workDate) || null;
  }

  function hasDormStudentsInGroups(groupCodes) {
    if (!groupCodes || groupCodes.length === 0) return false;
    const appMap = new Map(apps.map(a => [Number(a.id), a]));
    return students.some(s => {
      if (s.status !== 'Навчається' || !groupCodes.includes(s.group_code)) return false;
      const app = appMap.get(Number(s.application_id));
      return app?.needs_dormitory === true;
    });
  }

  function openSlotModal(curatorEntry, dayObj) {
    const existing = findSlot(curatorEntry.key, dayObj.iso);
    const currentCode = existing?.activity_code || '';
    const currentHours = existing?.hours_count ?? (currentCode ? getDefaultHours(currentCode) : 0);
    const currentGroup = existing?.group_code || curatorEntry.groupCodes[0] || '';
    const currentFormat = existing?.work_format || 'Очно';
    const currentTopic = existing?.topic || '';

    const sortedGroups = [...groups].sort((a, b) => {
      const aMine = curatorEntry.groupCodes.includes(a.group_code) ? 0 : 1;
      const bMine = curatorEntry.groupCodes.includes(b.group_code) ? 0 : 1;
      if (aMine !== bMine) return aMine - bMine;
      return String(a.group_code).localeCompare(String(b.group_code), 'uk');
    });

    const groupOpts = sortedGroups.map(g => {
      const mark = curatorEntry.groupCodes.includes(g.group_code) ? ' [закріплена]' : '';
      return `<option value="${escapeHtml(g.group_code)}" ${currentGroup === g.group_code ? 'selected' : ''}>${escapeHtml(g.group_code)} — ${escapeHtml(g.group_name || '')}${mark}</option>`;
    }).join('');

    const modal = openModal({
      title: `Слот графіка: ${curatorEntry.profile.curator_full_name} (${formatDateUA(dayObj.iso)}, ${dayObj.dowLabel})`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `
        <label class="field">Код активності *
          <select name="activity_code">
            <option value="" ${currentCode === '' ? 'selected' : ''}>— Очистити клітинку —</option>
            <option value="ПК" ${currentCode === 'ПК' ? 'selected' : ''}>ПК — Чергування у Приймальній комісії ПВ</option>
            <option value="КГ" ${currentCode === 'КГ' ? 'selected' : ''}>КГ — Проведення кураторської години</option>
            <option value="ГР" ${currentCode === 'ГР' ? 'selected' : ''}>ГР — Супровід поселення / гуртожиток</option>
            <option value="В" ${currentCode === 'В' ? 'selected' : ''}>В — Вихідний / звільнений через сесію</option>
          </select>
        </label>
        <div class="form-grid">
          <label class="field">Кількість годин
            <input type="number" step="0.5" min="0" name="hours_count" value="${escapeHtml(currentHours)}">
          </label>
          <label class="field">Формат проведення
            <select name="work_format">
              <option value="Очно" ${currentFormat === 'Очно' ? 'selected' : ''}>Очно</option>
              <option value="Дистанційно" ${currentFormat === 'Дистанційно' ? 'selected' : ''}>Дистанційно</option>
            </select>
          </label>
        </div>
        <label class="field">Група ПВ
          <select name="group_code">
            <option value="">— не прив’язано —</option>
            ${groupOpts}
          </select>
        </label>
        <label class="field">Тема заходу / примітка чергування
          <input name="topic" value="${escapeHtml(currentTopic)}" placeholder="Наприклад: Консультування вступників у ПК, перевірка скан-копій">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick() {
        const code = modal.querySelector('[name="activity_code"]').value;
        if (!code) {
          if (existing) {
            await supabase.from('curator_schedule').delete().eq('id', existing.id);
            await logAudit('SCHEDULE_CLEAR_SLOT', curatorEntry.key, `Очищено слот ${dayObj.iso} для ${curatorEntry.profile.curator_full_name}`);
          }
          await loadData();
          draw();
          return;
        }

        const hours_count = Number(modal.querySelector('[name="hours_count"]').value) || 0;
        const work_format = modal.querySelector('[name="work_format"]').value;
        const group_code = modal.querySelector('[name="group_code"]').value || null;
        const topic = modal.querySelector('[name="topic"]').value.trim() || null;

        const payload = {
          curator_key: curatorEntry.key,
          curator_full_name: curatorEntry.profile.curator_full_name,
          work_date: dayObj.iso,
          activity_code: code,
          hours_count,
          group_code,
          work_format,
          topic
        };

        const { error } = await supabase
          .from('curator_schedule')
          .upsert(payload, { onConflict: 'curator_key,work_date' });
        if (error) throw error;

        await logAudit(
          'SCHEDULE_SAVE_SLOT',
          curatorEntry.key,
          `Збережено ${code} (${hours_count} год) на ${dayObj.iso} для ${curatorEntry.profile.curator_full_name}`
        );
        await loadData();
        draw();
      }
    });

    const codeSel = modal.querySelector('[name="activity_code"]');
    const hoursInp = modal.querySelector('[name="hours_count"]');
    codeSel.addEventListener('change', () => {
      hoursInp.value = String(getDefaultHours(codeSel.value));
    });
  }

  function openAutoFillModal(roster, meta) {
    if (roster.length === 0) {
      alert('Активні куратори відсутні. Спершу додайте наставників у розділі «Закріплення кураторів груп».');
      return;
    }

    const weekdayOpts = WEEKDAY_OPTIONS.map(w =>
      `<option value="${w.val}" ${w.val === 3 ? 'selected' : ''}>${w.label}</option>`
    ).join('');

    openModal({
      title: `Майстер автозаповнення графіка — ${meta.monthName} ${meta.year}`,
      primaryBtnText: 'ЗАПОВНИТИ ГРАФІК',
      bodyHtml: `
        <div class="info-note">
          Алгоритм рівномірно (round-robin) розподілить чергування <b>ПК</b> по робочих днях (Пн–Пт), призначить кураторські години <b>КГ</b> для груп та за потреби додасть супровід гуртожитку <b>ГР</b>.
        </div>
        <div class="form-grid">
          <label class="field">Тривалість зміни в ПК (год)
            <input type="number" step="0.5" min="0.5" name="pk_hours" value="4">
          </label>
          <label class="field">Тривалість кураторської години (год)
            <input type="number" step="0.5" min="0.5" name="kg_hours" value="1.5">
          </label>
        </div>
        <label class="field">День тижня проведення кураторських годин (КГ)
          <select name="kg_weekday">${weekdayOpts}</select>
        </label>
        <label class="checkbox-inline" style="margin-top:6px;">
          <input type="checkbox" name="plan_gr" checked>
          Планувати супровід гуртожитку (ГР) 1 раз на 2 тижні для кураторів, у групах яких є слухачі з needs_dormitory = true
        </label>
        <label class="checkbox-inline">
          <input type="checkbox" name="overwrite" checked>
          Перезаписати існуючі позначки за цей місяць
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const pkHours = Number(m.querySelector('[name="pk_hours"]').value) || 4;
        const kgHours = Number(m.querySelector('[name="kg_hours"]').value) || 1.5;
        const kgWeekday = Number(m.querySelector('[name="kg_weekday"]').value) || 3;
        const planGr = m.querySelector('[name="plan_gr"]').checked;
        const overwrite = m.querySelector('[name="overwrite"]').checked;

        if (overwrite) {
          const { error: delErr } = await supabase
            .from('curator_schedule')
            .delete()
            .gte('work_date', meta.firstIso)
            .lte('work_date', meta.lastIso);
          if (delErr) throw delErr;
        }

        const existingSet = overwrite
          ? new Set()
          : new Set(scheduleRows.map(r => `${r.curator_key}|${r.work_date}`));

        const toInsert = [];
        const occupied = new Set();
        const workDays = meta.days.filter(d => !d.isWeekend);

        const curatorsWithGroups = roster.filter(c => c.groupCodes.length > 0);
        for (const day of workDays) {
          if (day.dow !== kgWeekday) continue;
          for (const c of curatorsWithGroups) {
            const slotKey = `${c.key}|${day.iso}`;
            if (existingSet.has(slotKey) || occupied.has(slotKey)) continue;
            toInsert.push({
              curator_key: c.key,
              curator_full_name: c.profile.curator_full_name,
              work_date: day.iso,
              activity_code: 'КГ',
              hours_count: kgHours,
              group_code: c.groupCodes[0] || null,
              work_format: 'Дистанційно',
              topic: 'Адаптаційна кураторська година: організація навчання та підготовка до НМТ'
            });
            occupied.add(slotKey);
          }
        }

        if (planGr) {
          const dormCurators = curatorsWithGroups.filter(c => hasDormStudentsInGroups(c.groupCodes));
          const grCandidates = workDays.filter(d => d.dow === (kgWeekday === 4 ? 2 : 4));
          const grDates = grCandidates.filter((_, idx) => idx % 2 === 0);
          for (const day of grDates) {
            for (const c of dormCurators) {
              const slotKey = `${c.key}|${day.iso}`;
              if (existingSet.has(slotKey) || occupied.has(slotKey)) continue;
              toInsert.push({
                curator_key: c.key,
                curator_full_name: c.profile.curator_full_name,
                work_date: day.iso,
                activity_code: 'ГР',
                hours_count: 2,
                group_code: c.groupCodes[0] || null,
                work_format: 'Очно',
                topic: 'Супровід проживання та побутові питання слухачів у гуртожитку'
              });
              occupied.add(slotKey);
            }
          }
        }

        let rrIdx = 0;
        for (const day of workDays) {
          let chosen = null;
          for (let attempt = 0; attempt < roster.length; attempt++) {
            const candidate = roster[(rrIdx + attempt) % roster.length];
            const slotKey = `${candidate.key}|${day.iso}`;
            if (!existingSet.has(slotKey) && !occupied.has(slotKey)) {
              chosen = candidate;
              rrIdx = (rrIdx + attempt + 1) % roster.length;
              break;
            }
          }
          if (chosen) {
            const slotKey = `${chosen.key}|${day.iso}`;
            toInsert.push({
              curator_key: chosen.key,
              curator_full_name: chosen.profile.curator_full_name,
              work_date: day.iso,
              activity_code: 'ПК',
              hours_count: pkHours,
              group_code: chosen.groupCodes[0] || null,
              work_format: 'Очно',
              topic: 'Чергування у Приймальній комісії ПВ, консультування вступників'
            });
            occupied.add(slotKey);
          }
        }

        if (toInsert.length > 0) {
          const { error: insErr } = await supabase
            .from('curator_schedule')
            .upsert(toInsert, { onConflict: 'curator_key,work_date' });
          if (insErr) throw insErr;
        }

        await logAudit('SCHEDULE_AUTOFILL', selectedMonth, `Автозаповнення графіка за ${selectedMonth}: додано ${toInsert.length} записів`);
        await loadData();
        draw();
      }
    });
  }

  function printPkScheduleDocument(roster, meta) {
    const dayHeaders = meta.days.map(d =>
      `<th style="${d.isWeekend ? 'background:#e8e8e8;' : ''}font-size:7.5pt;padding:2px 1px;width:19px;">${d.dayStr}<br><span style="font-weight:400;">${d.dowLabel}</span></th>`
    ).join('');

    const rowsHtml = roster.map((c, idx) => {
      let pkCount = 0;
      const cells = meta.days.map(d => {
        const slot = findSlot(c.key, d.iso);
        const isPk = slot?.activity_code === 'ПК';
        if (isPk) pkCount++;
        return `<td style="text-align:center;font-size:7.5pt;padding:2px 1px;${d.isWeekend ? 'background:#f0f0f0;' : ''}">${isPk ? '<b>ПК</b>' : ''}</td>`;
      }).join('');
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="text-align:left;padding:2px 4px;white-space:nowrap;">${escapeHtml(c.profile.curator_full_name || '—')} (${escapeHtml(c.profile.curator_group || '—')})</td>
          ${cells}
          <td style="text-align:center;"><b>${pkCount}</b></td>
        </tr>`;
    }).join('') || `<tr><td colspan="${meta.days.length + 3}" style="text-align:center;">Куратори відсутні</td></tr>`;

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Графік чергувань у ПК ПВ — ${escapeHtml(meta.monthName)} ${meta.year}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: "Times New Roman", serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 10mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .top-approve { text-align: right; font-size: 9.5pt; margin-bottom: 10px; line-height: 1.35; }
    .header { text-align: center; font-weight: bold; margin-bottom: 6px; line-height: 1.25; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12pt; margin: 6px 0 10px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #000; }
    th { background: #f2f2f2; text-align: center; }
  </style>
</head>
<body>
  <div class="page">
    <div class="top-approve">
      <b>ЗАТВЕРДЖУЮ:</b><br>
      Відповідальний секретар приймальної комісії ПВ<br>
      ______________ / Ісіков Я. А. /
    </div>
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Графік чергувань кураторів у Приймальній комісії ПВ на ${escapeHtml(meta.monthName)} ${meta.year} р.</h2>
    <table>
      <thead>
        <tr>
          <th style="width:24px;">№</th>
          <th style="min-width:170px;">ПІБ куратора (акад. група)</th>
          ${dayHeaders}
          <th style="width:40px;">Змін ПК</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="margin-top:10px;font-size:8.5pt;">
      <b>Примітка:</b> ПК — чергування у Приймальній комісії ПВ (консультування вступників, перевірка скан-копій документів). Дата формування: ${escapeHtml(formatDateUA(new Date().toISOString()))}.
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Графік чергувань у ПК ПВ (${meta.monthName} ${meta.year})`,
      html,
      `Графік_ПК_${selectedMonth}`
    );
  }

  function printSummaryHoursReport(roster, meta) {
    let totalPk = 0;
    let totalKg = 0;
    let totalGr = 0;
    let totalHoursAll = 0;

    const rowsHtml = roster.map((c, idx) => {
      const myRows = scheduleRows.filter(r => r.curator_key === c.key);
      const pkCnt = myRows.filter(r => r.activity_code === 'ПК').length;
      const kgCnt = myRows.filter(r => r.activity_code === 'КГ').length;
      const grCnt = myRows.filter(r => r.activity_code === 'ГР').length;
      const hoursSum = myRows.reduce((acc, r) => acc + (Number(r.hours_count) || 0), 0);
      const topics = [...new Set(myRows.map(r => (r.topic || '').trim()).filter(Boolean))].join('; ') || '—';

      totalPk += pkCnt;
      totalKg += kgCnt;
      totalGr += grCnt;
      totalHoursAll += hoursSum;

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><b>${escapeHtml(c.profile.curator_full_name || '—')}</b></td>
          <td>${escapeHtml(c.profile.curator_faculty || '—')}, ${escapeHtml(c.profile.curator_group || '—')}, ${escapeHtml(c.profile.curator_course || '—')}</td>
          <td>${escapeHtml(c.groupCodes.join(', ') || '—')}</td>
          <td style="text-align:center;">${pkCnt}</td>
          <td style="text-align:center;">${kgCnt}</td>
          <td style="text-align:center;">${grCnt}</td>
          <td style="text-align:center;"><b>${hoursSum.toFixed(1)}</b></td>
          <td style="font-size:8.5pt;">${escapeHtml(topics)}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="9" style="text-align:center;">Записи відсутні</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Зведений табель кураторських годин — ${escapeHtml(meta.monthName)} ${meta.year}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 12mm; }
    body { font-family: "Times New Roman", serif; font-size: 10pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.3; }
    .page { width: 210mm; margin: 0 auto; padding: 15mm 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 10px; line-height: 1.3; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12pt; margin: 8px 0 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; vertical-align: top; }
    th { background: #f2f2f2; text-align: center; }
    tfoot td { font-weight: bold; background: #fafafa; }
    .basis { margin-top: 12px; font-style: italic; font-size: 9.5pt; }
    .signs { margin-top: 28px; display: flex; justify-content: space-between; font-size: 10pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведений табель / Звіт про виконання кураторських годин за ${escapeHtml(meta.monthName)} ${meta.year} р.</h2>
    <table>
      <thead>
        <tr>
          <th style="width:24px;">№</th>
          <th>ПІБ куратора</th>
          <th>Факультет, акад. група, курс</th>
          <th>Закріплені групи ПВ</th>
          <th>Змін ПК</th>
          <th>Заходів КГ</th>
          <th>Виїздів ГР</th>
          <th>Всього год.</th>
          <th>Перелік тем проведених заходів</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right;">РАЗОМ ЗА МІСЯЦЬ:</td>
          <td style="text-align:center;">${totalPk}</td>
          <td style="text-align:center;">${totalKg}</td>
          <td style="text-align:center;">${totalGr}</td>
          <td style="text-align:center;">${totalHoursAll.toFixed(1)}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
    <p class="basis">Звіт є підставою для нарахування додаткових балів у рейтингу успішності за громадську, волонтерську та профорієнтаційну діяльність у ДТЕУ.</p>
    <div class="signs">
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
      <div>Завідувач підготовчого відділення ______________ / ________________ /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Зведений табель годин (${meta.monthName} ${meta.year})`,
      html,
      `Зведений_табель_кураторів_${selectedMonth}`
    );
  }

  function draw() {
    const meta = getMonthMeta(selectedMonth);
    const roster = buildActiveCuratorsRoster();

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <label>Місяць та рік:
          <input type="month" id="sched-month" value="${escapeHtml(selectedMonth)}" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        </label>
        <label>Тип активності:
          <select id="sched-activity-filter">
            <option value="ALL" ${activityFilter === 'ALL' ? 'selected' : ''}>Усі види робіт</option>
            <option value="ПК" ${activityFilter === 'ПК' ? 'selected' : ''}>ПК — Чергування у Приймальній комісії ПВ</option>
            <option value="КГ" ${activityFilter === 'КГ' ? 'selected' : ''}>КГ — Кураторські години та супровід груп</option>
            <option value="ГР" ${activityFilter === 'ГР' ? 'selected' : ''}>ГР — Організаційно-виховні заходи / гуртожиток</option>
          </select>
        </label>
        <span class="sg-counter">
          Період: <b>${escapeHtml(meta.monthName)} ${meta.year}</b> &nbsp;|&nbsp; Записів у табелі: <b>${scheduleRows.length}</b>
        </span>
      </div>
      <div class="sg-actions">
        <button type="button" class="btn small" id="btn-sched-autofill">МАЙСТЕР АВТОЗАПОВНЕННЯ ГРАФІКА</button>
        <button type="button" class="btn small secondary" id="btn-sched-print-pk">ГРАФІК ЧЕРГУВАНЬ У ПК (А4 LANDSCAPE)</button>
        <button type="button" class="btn small secondary" id="btn-sched-print-report">ЗВЕДЕНИЙ ТАБЕЛЬ / ЗВІТ ГОДИН (А4)</button>
        <button type="button" class="btn small secondary" id="btn-sched-clear-month">ОЧИСТИТИ МІСЯЦЬ</button>
      </div>
    `;

    const legend = document.createElement('div');
    legend.className = 'sched-legend';
    legend.innerHTML = `
      <span><b>Коди табеля:</b></span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-pk">ПК</span> Чергування у Приймальній комісії (4 год)</span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-kg">КГ</span> Кураторська година (1.5 год)</span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-gr">ГР</span> Гуртожиток / виховні заходи (2 год)</span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-v">В</span> Вихідний / сесія (0 год)</span>
    `;

    const dayThHtml = meta.days.map(d =>
      `<th class="${d.isWeekend ? 'sched-weekend' : ''}" title="${formatDateUA(d.iso)} (${d.dowLabel})">${d.dayStr}<br><span style="font-weight:400;font-size:10px;">${d.dowLabel}</span></th>`
    ).join('');

    const tbodyHtml = roster.map((c, idx) => {
      const myRows = scheduleRows.filter(r => r.curator_key === c.key);
      const pkCount = myRows.filter(r => r.activity_code === 'ПК').length;
      const kgGrCount = myRows.filter(r => r.activity_code === 'КГ' || r.activity_code === 'ГР').length;
      const totalHours = myRows.reduce((acc, r) => acc + (Number(r.hours_count) || 0), 0);

      const cellsHtml = meta.days.map(d => {
        const slot = findSlot(c.key, d.iso);
        const visibleSlot = slot && (activityFilter === 'ALL' || slot.activity_code === activityFilter) ? slot : null;
        const badgeHtml = visibleSlot
          ? `<span class="${getBadgeClass(visibleSlot.activity_code)}" title="${escapeHtml(`${visibleSlot.activity_code}: ${visibleSlot.hours_count} год${visibleSlot.topic ? ' — ' + visibleSlot.topic : ''}`)}">${escapeHtml(visibleSlot.activity_code)}</span>`
          : '';
        return `<td class="sched-cell ${d.isWeekend ? 'sched-weekend' : ''}" data-cur-key="${escapeHtml(c.key)}" data-date="${escapeHtml(d.iso)}">${badgeHtml}</td>`;
      }).join('');

      return `
        <tr>
          <td>${idx + 1}</td>
          <td class="sched-col-name">
            <b>${escapeHtml(c.profile.curator_full_name || '—')}</b>
            <div style="font-size:10px;color:#616161;">${escapeHtml(c.profile.curator_group || '—')}</div>
          </td>
          <td class="sched-col-groups">${escapeHtml(c.groupCodes.join(', ') || '—')}</td>
          ${cellsHtml}
          <td class="sched-col-sum">${pkCount}</td>
          <td class="sched-col-sum">${kgGrCount}</td>
          <td class="sched-col-sum">${totalHours.toFixed(1)}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="${meta.days.length + 6}" style="text-align:center;padding:14px;">Активні куратори відсутні. Додайте наставників у модулі «Закріплення кураторів груп».</td></tr>`;

    const gridWrap = document.createElement('div');
    gridWrap.className = 'sched-grid-wrap';
    gridWrap.innerHTML = `
      <table class="sched-table">
        <thead>
          <tr>
            <th class="sched-col-num">№</th>
            <th class="sched-col-name">ПІБ куратора (група)</th>
            <th class="sched-col-groups">Закріплені групи ПВ</th>
            ${dayThHtml}
            <th class="sched-col-sum">Змін ПК</th>
            <th class="sched-col-sum">Курат. год. (КГ+ГР)</th>
            <th class="sched-col-sum">Всього год.</th>
          </tr>
        </thead>
        <tbody>${tbodyHtml}</tbody>
      </table>
    `;

    workspace.replaceChildren(titleEl, toolbar, legend, gridWrap);

    toolbar.querySelector('#sched-month').addEventListener('change', async e => {
      if (!e.target.value) return;
      selectedMonth = e.target.value;
      await loadData();
      draw();
    });

    toolbar.querySelector('#sched-activity-filter').addEventListener('change', e => {
      activityFilter = e.target.value;
      draw();
    });

    toolbar.querySelector('#btn-sched-autofill').addEventListener('click', () => {
      openAutoFillModal(roster, meta);
    });

    toolbar.querySelector('#btn-sched-print-pk').addEventListener('click', () => {
      printPkScheduleDocument(roster, meta);
    });

    toolbar.querySelector('#btn-sched-print-report').addEventListener('click', () => {
      printSummaryHoursReport(roster, meta);
    });

    toolbar.querySelector('#btn-sched-clear-month').addEventListener('click', () => {
      openModal({
        title: `Очистити графік за ${meta.monthName} ${meta.year}`,
        primaryBtnText: 'ОЧИСТИТИ',
        bodyHtml: `<div class="warn-note">Ви дійсно бажаєте видалити всі записи графіка чергувань та кураторських годин за <b>${escapeHtml(meta.monthName)} ${meta.year}</b> (${scheduleRows.length} записів)?</div>`,
        async onPrimaryClick() {
          const { error } = await supabase
            .from('curator_schedule')
            .delete()
            .gte('work_date', meta.firstIso)
            .lte('work_date', meta.lastIso);
          if (error) throw error;
          await logAudit('SCHEDULE_CLEAR_MONTH', selectedMonth, `Очищено всі записи графіка за ${selectedMonth}`);
          await loadData();
          draw();
        }
      });
    });

    gridWrap.querySelectorAll('.sched-cell').forEach(td => {
      td.addEventListener('click', () => {
        const curKey = td.dataset.curKey;
        const iso = td.dataset.date;
        const entry = roster.find(c => c.key === curKey);
        const dayObj = meta.days.find(d => d.iso === iso);
        if (entry && dayObj) openSlotModal(entry, dayObj);
      });
    });
  }

  await loadData();
  draw();
}

/**
 * Підмодуль 3. «Журнал відвідуваності та успішності» (#journal)
 * Інтерактивна матриця відвідуваності по групах та предметах із прямим збереженням у attendance_records,
 * автоматичним зняттям 10-денного контролю та генерацією 3 документів за ДСТУ 4163:2020.
 */
export async function renderJournalModule(workspace) {
  const pageTitle = 'Журнал відвідуваності та успішності';
  const UA_MONTHS = [
    'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
    'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'
  ];
  const HOURS_PER_LESSON = 2;

  const now = new Date();
  let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let selectedGroupCode = '';
  let selectedSubject = BASE_SUBJECTS[0];
  let selectedStudentId = null;
  let statusNotice = '';

  let groups = [];
  let assignments = [];
  let students = [];
  let persons = [];
  let apps = [];
  let allAttendance = [];
  let allDisciplines = [];
  let allSyllabus = [];
  const sessionDatesByKey = new Map(); // `${groupCode}|${subject}` -> Set<isoDate>

  async function loadData() {
    const [gData, aData, sRes, pRes, appRes, attRes, discData, sylData] = await Promise.all([
      safeFetchTable('study_groups', 'group_code', true),
      safeFetchTable('curator_assignments', 'id', false),
      supabase.from('students_pv').select('*').order('id', { ascending: true }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      safeFetchTable('attendance_records', 'lesson_date', true),
      safeFetchTable('disciplines', 'id', true),
      safeFetchTable('discipline_syllabus', 'lesson_number', true)
    ]);
    groups = gData;
    assignments = aData;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = appRes.data || [];
    allAttendance = attRes;
    allDisciplines = discData;
    allSyllabus = sylData;

    const storedGroup = sessionStorage.getItem('selected_journal_group');
    if (storedGroup && groups.some(g => g.group_code === storedGroup)) {
      selectedGroupCode = storedGroup;
    } else if (!selectedGroupCode || !groups.some(g => g.group_code === selectedGroupCode)) {
      selectedGroupCode = groups[0]?.group_code || '';
    }
  }

  function getGroupStudents(groupCode) {
    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    return students
      .filter(s => s.group_code === groupCode)
      .sort((a, b) => {
        const aActive = a.status === 'Навчається' ? 0 : 1;
        const bActive = b.status === 'Навчається' ? 0 : 1;
        if (aActive !== bActive) return aActive - bActive;
        const aName = personName(pMap.get(Number(a.person_id)));
        const bName = personName(pMap.get(Number(b.person_id)));
        return aName.localeCompare(bName, 'uk');
      });
  }

  function getGroupSubjects(group) {
    const planDiscs = group?.study_plan_id
      ? allDisciplines.filter(d => Number(d.study_plan_id) === Number(group.study_plan_id))
      : [];

    if (planDiscs.length > 0) {
      const gStudents = students.filter(s => s.group_code === group?.group_code);
      const appMap = new Map(apps.map(a => [Number(a.id), a]));
      const groupElectives = new Set(
        gStudents.map(s => formatAppSubject(appMap.get(Number(s.application_id)))).filter(Boolean)
      );
      if (group?.elective_subject) groupElectives.add(formatAppSubject(group));

      const ordered = [];
      for (const subj of BASE_SUBJECTS) {
        if (planDiscs.some(d => d.subject_name === subj) && !ordered.includes(subj)) ordered.push(subj);
      }
      for (const d of planDiscs) {
        const kind = d.component_kind || '';
        const isElective = kind.includes('Вибірковий') || (d.is_required === false && !BASE_SUBJECTS.includes(d.subject_name));
        if (isElective) {
          if (groupElectives.size === 0 || groupElectives.has(d.subject_name) || group?.is_interdisciplinary_stream) {
            if (!ordered.includes(d.subject_name)) ordered.push(d.subject_name);
          }
        }
      }
      for (const d of planDiscs) {
        if (d.component_kind === 'Обов’язковий компонент' && !ordered.includes(d.subject_name)) {
          ordered.push(d.subject_name);
        }
      }
      if (ordered.length > 0) return ordered;
    }

    const list = [...BASE_SUBJECTS];
    const gStudents = students.filter(s => s.group_code === group?.group_code);
    const appMap = new Map(apps.map(a => [Number(a.id), a]));

    if (group?.is_interdisciplinary_stream) {
      for (const s of gStudents) {
        const subj = formatAppSubject(appMap.get(Number(s.application_id)));
        if (subj && !list.includes(subj)) list.push(subj);
      }
    } else if (group?.elective_subject) {
      const subj = formatAppSubject(group);
      if (subj && !list.includes(subj)) list.push(subj);
    }

    for (const r of allAttendance) {
      if (r.group_code === group?.group_code && r.subject_name && !list.includes(r.subject_name)) {
        list.push(r.subject_name);
      }
    }
    return list;
  }

  function getSubjectRequiredHours(group, subject) {
    if (group?.study_plan_id) {
      const found = allDisciplines.find(
        d => Number(d.study_plan_id) === Number(group.study_plan_id) && d.subject_name === subject
      );
      if (found) {
        const hrs = Number(found.auditory_hours ?? found.hours_count ?? 0);
        if (hrs > 0) return hrs;
      }
    }
    return 90;
  }
    } else if (group?.elective_subject) {
      const subj = formatAppSubject(group);
      if (subj && !list.includes(subj)) list.push(subj);
    }

    // Додаємо предмети, які вже є в attendance_records для цієї групи
    for (const r of allAttendance) {
      if (r.group_code === group?.group_code && r.subject_name && !list.includes(r.subject_name)) {
        list.push(r.subject_name);
      }
    }
    return list;
  }

  function getCuratorForGroup(groupCode) {
    return assignments.find(a => a.group_code === groupCode && a.is_active === true) || null;
  }

  function getSessionDatesKey(groupCode, subject) {
    return `${groupCode}|${subject}`;
  }

  function getMonthDates(groupCode, subject, ym) {
    const set = new Set(sessionDatesByKey.get(getSessionDatesKey(groupCode, subject)) || []);
    for (const r of allAttendance) {
      if (r.group_code === groupCode && r.subject_name === subject && String(r.lesson_date || '').startsWith(ym)) {
        set.add(r.lesson_date);
      }
    }
    return [...set].sort((a, b) => String(a).localeCompare(String(b)));
  }

  function computeStudentStats(studentId, groupCode, subjectFilter = null) {
    const rows = allAttendance
      .filter(r => Number(r.student_id) === Number(studentId) && (!groupCode || r.group_code === groupCode))
      .sort((a, b) => String(a.lesson_date).localeCompare(String(b.lesson_date)));

    const scoped = subjectFilter ? rows.filter(r => r.subject_name === subjectFilter) : rows;

    let attendedHours = 0;
    let absentHours = 0;
    let sickHours = 0;
    let streakAbsent = 0;
    let maxStreakAbsent = 0;

    for (const r of scoped) {
      const hrs = Number(r.academic_hours) || HOURS_PER_LESSON;
      if (r.status === 'Я') {
        attendedHours += hrs;
        streakAbsent = 0;
      } else if (r.status === 'Н/Я') {
        absentHours += hrs;
        streakAbsent++;
        if (streakAbsent > maxStreakAbsent) maxStreakAbsent = streakAbsent;
      } else if (r.status === 'ХВ') {
        sickHours += hrs;
        streakAbsent = 0;
      }
    }

    const denom = attendedHours + absentHours;
    const attendancePct = denom > 0 ? Math.round((attendedHours / denom) * 100) : null;
    const isRisk = maxStreakAbsent >= 3 || (attendancePct !== null && attendancePct < 70);

    return {
      attendedHours,
      absentHours,
      sickHours,
      maxStreakAbsent,
      attendancePct,
      isRisk,
      allRows: rows
    };
  }

  function renderTenDayBadge(student) {
    if (student.status !== 'Навчається' || student.actual_attendance_started === true) return '';
    const days = calcDaysSince(student.study_start_date);
    if (days > 10) {
      return `<span class="jrn-control-badge overdue">Порушено 10 дн. (подання на скасування)</span>`;
    }
    const left = Math.max(0, 10 - days);
    return `<span class="jrn-control-badge pending">10-дн. контроль (залиш. ${left} дн.)</span>`;
  }

  function openAddLessonDatesModal(group, subject) {
    const [yStr, mStr] = selectedMonth.split('-');
    const year = Number(yStr) || now.getFullYear();
    const month = Number(mStr) || (now.getMonth() + 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    const defaultSingle = `${selectedMonth}-${String(Math.min(now.getDate(), daysInMonth)).padStart(2, '0')}`;

    const planDisc = group?.study_plan_id
      ? allDisciplines.find(d => Number(d.study_plan_id) === Number(group.study_plan_id) && d.subject_name === subject)
      : null;
    const sylCount = planDisc
      ? allSyllabus.filter(r => Number(r.discipline_id) === Number(planDisc.id)).length
      : 0;
    const reqHours = getSubjectRequiredHours(group, subject);

    openModal({
      title: `Додати дати занять — ${group.group_code} (${subject})`,
      primaryBtnText: 'ДОДАТИ ДАТИ',
      bodyHtml: `
        <div class="info-note">
          ${sylCount > 0
            ? `Заплановано за сіткою: <b>${sylCount} занять</b> (${reqHours} год.).`
            : `Нормативний обсяг дисципліни: <b>${reqHours} год.</b> (сітка занять ще не сформована).`}
        </div>
        <div class="card-section">
          <div class="card-section-title">Варіант 1. Одне заняття</div>
          <div class="card-section-body">
            <label class="field">Дата заняття
              <input type="date" name="single_date" value="${escapeHtml(defaultSingle)}">
            </label>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">Варіант 2. Пакетне додавання за розкладом на ${escapeHtml(UA_MONTHS[month - 1])} ${year} р.</div>
          <div class="card-section-body" style="display:flex;flex-wrap:wrap;gap:12px;">
            <label class="checkbox-inline"><input type="checkbox" name="dow_1"> Пн</label>
            <label class="checkbox-inline"><input type="checkbox" name="dow_2"> Вт</label>
            <label class="checkbox-inline"><input type="checkbox" name="dow_3"> Ср</label>
            <label class="checkbox-inline"><input type="checkbox" name="dow_4"> Чт</label>
            <label class="checkbox-inline"><input type="checkbox" name="dow_5"> Пт</label>
          </div>
        </div>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const singleDate = m.querySelector('[name="single_date"]').value;
        const selectedDows = [1, 2, 3, 4, 5].filter(d => m.querySelector(`[name="dow_${d}"]`)?.checked);
        const datesToAdd = new Set();

        if (selectedDows.length > 0) {
          for (let d = 1; d <= daysInMonth; d++) {
            const dt = new Date(year, month - 1, d);
            if (selectedDows.includes(dt.getDay())) {
              datesToAdd.add(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
            }
          }
        } else if (singleDate) {
          datesToAdd.add(singleDate);
        }

        if (datesToAdd.size === 0) {
          m.querySelector('.error').textContent = 'Оберіть дату заняття або принаймні один день тижня.';
          return false;
        }

        const key = getSessionDatesKey(group.group_code, subject);
        if (!sessionDatesByKey.has(key)) sessionDatesByKey.set(key, new Set());
        const targetSet = sessionDatesByKey.get(key);
        datesToAdd.forEach(d => targetSet.add(d));

        statusNotice = `Додано дат занять: ${datesToAdd.size} (${subject}, група ${group.group_code}).`;
        draw();
      }
    });
  }

  async function confirmAttendanceStartIfNeeded(student, person, lessonDate) {
    if (student.status !== 'Навчається' || student.actual_attendance_started === true) return false;
    await updateRow('students_pv', student.id, {
      actual_attendance_started: true,
      attendance_started_date: lessonDate
    });
    student.actual_attendance_started = true;
    student.attendance_started_date = lessonDate;

    await addStatusHistory({
      student_id: student.id,
      status: 'Початок занять підтверджено',
      event_date: lessonDate,
      notes: 'Автоматично за першою відміткою «Я» у журналі куратора'
    });
    await logAudit(
      'AUTO_CONFIRM_ATTENDANCE',
      student.id,
      `Слухача ${personName(person)} (ID ${student.id}) знято з 10-денного контролю за відміткою «Я» від ${formatDateUA(lessonDate)}`
    );
    return true;
  }

  function openReportModal(group, subject, monthMeta, pMap, appMap, curator) {
    const gStudents = getGroupStudents(group.group_code);

    openModal({
      title: 'Доповідна записка — параметри формування',
      primaryBtnText: 'СФОРМУВАТИ ДОКУМЕНТ (ДСТУ 4163:2020)',
      wide: true,
      bodyHtml: `
        <div class="info-note">
          Система автоматично проаналізує відвідуваність групи <b>${escapeHtml(group.group_code)}</b> по всіх предметах та виявить слухачів із перевищенням порогу <b>Н/Я</b> або простроченим 10-денним строком.
        </div>
        <label class="field">Поріг годин «Н/Я» для автоматичного включення
          <input type="number" step="1" min="0" name="threshold_hours" value="12">
        </label>
        <label class="field">Проведена куратором профілактична робота
          <input name="preventive_work" value="Проведено індивідуальні бесіди, надіслано повідомлення старості та законним представникам, здійснено контроль явки на заняття.">
        </label>
        <label class="field">Проєкт рішення
          <select name="decision_draft">
            <option value="винести попередження слухачу та встановити посилений кураторський контроль строком на 10 календарних днів">Винести попередження</option>
            <option value="підготувати подання на відрахування за невиконання вимог освітньої програми">Підготувати подання на відрахування за невиконання вимог освітньої програми</option>
            <option value="скасувати наказ про зарахування відповідно до п. 19 Порядку (Постанова КМУ № 1628) у зв'язку з непочатком навчання">Скасувати наказ за п. 19 Постанови № 1628</option>
          </select>
        </label>
      `,
      onPrimaryClick(m) {
        const threshold = Number(m.querySelector('[name="threshold_hours"]').value) || 0;
        const preventiveWork = m.querySelector('[name="preventive_work"]').value.trim() || '—';
        const decisionDraft = m.querySelector('[name="decision_draft"]').value;

        const violators = [];
        for (const s of gStudents) {
          const p = pMap.get(Number(s.person_id)) || {};
          const app = appMap.get(Number(s.application_id)) || {};
          const sRows = allAttendance.filter(r => Number(r.student_id) === Number(s.id) && r.group_code === group.group_code);
          const totalAbsent = sRows.filter(r => r.status === 'Н/Я').reduce((acc, r) => acc + (Number(r.academic_hours) || HOURS_PER_LESSON), 0);
          const hasAnyPresent = sRows.some(r => r.status === 'Я');
          const overdue10 = s.status === 'Навчається' && s.actual_attendance_started !== true && !hasAnyPresent && calcDaysSince(s.study_start_date) > 10;

          if (totalAbsent >= threshold || overdue10) {
            const bySubject = new Map();
            for (const r of sRows.filter(x => x.status === 'Н/Я')) {
              const subj = r.subject_name || '—';
              if (!bySubject.has(subj)) bySubject.set(subj, { hours: 0, dates: [] });
              const entry = bySubject.get(subj);
              entry.hours += Number(r.academic_hours) || HOURS_PER_LESSON;
              entry.dates.push(formatShortDateUA(r.lesson_date));
            }
            const subjSummary = [...bySubject.entries()].map(([subj, info]) =>
              `${escapeHtml(subj)}: <b>${info.hours} год.</b> (${escapeHtml(info.dates.join(', '))})`
            ).join('<br>') || (overdue10 ? 'Не приступив до занять (> 10 дн.)' : '—');

            violators.push({
              name: personName(p),
              groupCode: group.group_code,
              category: s.category_code || '—',
              phone: p.phone || '—',
              totalAbsent,
              overdue10,
              subjSummary,
              dorm: app.needs_dormitory ? 'Так' : 'Ні'
            });
          }
        }

        const rowsHtml = violators.map((v, idx) => `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td><b>${escapeHtml(v.name)}</b><br><span style="font-size:9pt;">Кат. ${escapeHtml(v.category)}, тел.: ${escapeHtml(v.phone)}</span></td>
            <td style="text-align:center;">${escapeHtml(v.groupCode)}</td>
            <td style="text-align:center;"><b>${v.totalAbsent}</b>${v.overdue10 ? '<br><span style="color:#b71c1c;font-size:8.5pt;">10 дн. порушено</span>' : ''}</td>
            <td>${v.subjSummary}</td>
            <td style="text-align:center;">${escapeHtml(v.dorm)}</td>
          </tr>`).join('') || '<tr><td colspan="6" style="text-align:center;">Порушень за заданим порогом не виявлено</td></tr>';

        const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Доповідна записка — група ${escapeHtml(group.group_code)}</title>
  <style>
    @page { size: A4 portrait; margin: 16mm 15mm 16mm 22mm; }
    body { font-family: "Times New Roman", serif; font-size: 11.5pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.35; }
    .page { width: 210mm; margin: 0 auto; padding: 16mm 15mm 16mm 22mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 16px; line-height: 1.25; }
    .addressee { width: 58%; margin-left: auto; margin-bottom: 14px; font-size: 11pt; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 12px 0; letter-spacing: 1px; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin: 10px 0; }
    th, td { border: 1px solid #000; padding: 4px 5px; vertical-align: top; }
    th { background: #f2f2f2; text-align: center; }
    .signs { margin-top: 28px; display: flex; justify-content: space-between; font-size: 11pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <div class="addressee">
      Завідувачу Підготовчого відділення<br>
      «Відкритий шлях до вищої освіти» ДТЕУ<br>
      від старшого куратора ${escapeHtml(DEFAULT_SENIOR_CURATOR)}<br>
      та куратора групи ${escapeHtml(group.group_code)} (${escapeHtml(curator?.curator_full_name || '—')})
    </div>
    <h2>Доповідна записка</h2>
    <p><b>Дата:</b> ${escapeHtml(formatDateUA(new Date().toISOString()))} &nbsp;|&nbsp; <b>Період аналізу:</b> ${escapeHtml(monthMeta.monthName)} ${monthMeta.year} р. &nbsp;|&nbsp; <b>Поріг Н/Я:</b> ${threshold} год.</p>
    <p>Доводжу до Вашого відома про порушення навчальної дисципліни та систематичні пропуски занять без поважних причин (<b>Н/Я</b>) слухачами групи <b>${escapeHtml(group.group_code)}</b>:</p>
    <table>
      <thead>
        <tr>
          <th style="width:28px;">№</th>
          <th>ПІБ слухача, контакти</th>
          <th>Група</th>
          <th>Всього Н/Я</th>
          <th>Пропуски по предметах та датах</th>
          <th>Гуртожиток</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <p><b>Проведена куратором профілактична робота:</b> ${escapeHtml(preventiveWork)}</p>
    <p><b>Пропоную:</b> ${escapeHtml(decisionDraft)}.</p>
    <div class="signs">
      <div>Куратор групи ______________ / ${escapeHtml(curator?.curator_full_name || '—')} /</div>
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

        openDocExportWindow(`Доповідна_записка_${group.group_code}`, html, `Доповідна_записка_${group.group_code}_${selectedMonth}`);
      }
    });
  }

  function printMonthlyAttendanceSheet(group, subject, monthMeta, pMap, curator) {
    const gStudents = getGroupStudents(group.group_code);
    const dates = getMonthDates(group.group_code, subject, selectedMonth);

    const dateHeaders = dates.map(d => `<th style="font-size:8.5pt;padding:2px 3px;">${escapeHtml(formatShortDateUA(d))}</th>`).join('');
    const rowsHtml = gStudents.map((s, idx) => {
      const p = pMap.get(Number(s.person_id)) || {};
      const stSubj = computeStudentStats(s.id, group.group_code, subject);
      const stAll = computeStudentStats(s.id, group.group_code, null);

      const cells = dates.map(d => {
        const rec = allAttendance.find(r => Number(r.student_id) === Number(s.id) && r.subject_name === subject && r.lesson_date === d);
        return `<td style="text-align:center;font-size:8.5pt;">${escapeHtml(rec?.status || '')}</td>`;
      }).join('');

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(personName(p))}${s.status !== 'Навчається' ? ` <span style="font-size:8pt;">[${escapeHtml(s.status)}]</span>` : ''}</td>
          ${cells}
          <td style="text-align:center;">${stSubj.attendedHours}</td>
          <td style="text-align:center;">${stSubj.absentHours}</td>
          <td style="text-align:center;">${stSubj.sickHours}</td>
          <td style="text-align:center;">${stSubj.attendancePct !== null ? `${stSubj.attendancePct}%` : '—'}</td>
          <td style="text-align:center;"><b>${stAll.attendedHours}</b> / ${stAll.absentHours}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="${dates.length + 7}" style="text-align:center;">Слухачі відсутні</td></tr>`;

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Зведена відомість відвідуваності — ${escapeHtml(group.group_code)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: "Times New Roman", serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 10mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 8px; line-height: 1.25; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12pt; margin: 6px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
    th, td { border: 1px solid #000; padding: 3px 4px; }
    th { background: #f2f2f2; text-align: center; }
    .signs { margin-top: 24px; display: flex; justify-content: space-between; font-size: 10pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведена відомість обліку відвідуваності занять групи ${escapeHtml(group.group_code)}</h2>
    <div style="margin-bottom:8px;font-size:9.5pt;">
      <b>Дисципліна:</b> ${escapeHtml(subject)} &nbsp;|&nbsp; <b>Місяць:</b> ${escapeHtml(monthMeta.monthName)} ${monthMeta.year} р. &nbsp;|&nbsp; <b>Куратор:</b> ${escapeHtml(curator?.curator_full_name || '—')}
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:24px;">№</th>
          <th style="min-width:165px;">ПІБ слухача</th>
          ${dateHeaders}
          <th>Я (год)</th>
          <th>Н/Я (год)</th>
          <th>ХВ (год)</th>
          <th>% відв.</th>
          <th>Усього Я/Н/Я</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="signs">
      <div>Куратор групи ______________ / ${escapeHtml(curator?.curator_full_name || '—')} /</div>
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(`Відомість_відвідуваності_${group.group_code}`, html, `Відомість_відвідуваності_${group.group_code}_${selectedMonth}`);
  }

  function printStudentSupportCard(student, group, pMap, curator) {
    const p = pMap.get(Number(student.person_id)) || {};
    const statsAll = computeStudentStats(student.id, group.group_code, null);
    const rowsHtml = statsAll.allRows.map((r, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td style="text-align:center;">${escapeHtml(formatDateUA(r.lesson_date))}</td>
        <td>${escapeHtml(r.subject_name || '—')}</td>
        <td style="text-align:center;"><b>${escapeHtml(r.status || '—')}</b></td>
        <td style="text-align:center;">${escapeHtml(r.academic_hours || HOURS_PER_LESSON)}</td>
      </tr>`).join('') || '<tr><td colspan="5" style="text-align:center;">Записи відвідуваності відсутні</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Картка індивідуального супроводу — ${escapeHtml(personName(p))}</title>
  <style>
    @page { size: A4 portrait; margin: 16mm; }
    body { font-family: "Times New Roman", serif; font-size: 11pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.35; }
    .page { width: 210mm; margin: 0 auto; padding: 16mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 12px; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 10px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 10pt; margin: 10px 0; }
    th, td { border: 1px solid #000; padding: 4px 6px; }
    th { background: #f2f2f2; }
    .box { border: 1px solid #000; padding: 8px; min-height: 70px; margin-top: 8px; }
    .signs { margin-top: 24px; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Картка індивідуального супроводу слухача групи ризику</h2>
    <p><b>ПІБ слухача:</b> ${escapeHtml(personName(p))} &nbsp;|&nbsp; <b>Група:</b> ${escapeHtml(group.group_code)} &nbsp;|&nbsp; <b>Телефон:</b> ${escapeHtml(p.phone || '—')}</p>
    <p><b>Статус:</b> ${escapeHtml(student.status || '—')} &nbsp;|&nbsp; <b>10-денний контроль:</b> ${student.actual_attendance_started ? 'Знято' : 'На контролі'} &nbsp;|&nbsp; <b>Відвідуваність:</b> ${statsAll.attendancePct !== null ? `${statsAll.attendancePct}%` : '—'} (Я: ${statsAll.attendedHours} год., Н/Я: ${statsAll.absentHours} год., ХВ: ${statsAll.sickHours} год.)</p>
    <table>
      <thead><tr><th>№</th><th>Дата</th><th>Дисципліна</th><th>Відмітка</th><th>Годин</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <p><b>Фіксація бесіди куратора зі слухачем / законними представниками:</b></p>
    <div class="box">Дата бесіди: ______________ &nbsp; Присутні: ___________________________<br>Короткий зміст та домовленості: ______________________________________</div>
    <div class="signs">
      <div>Куратор ______________ / ${escapeHtml(curator?.curator_full_name || '—')} /</div>
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(`Картка_супроводу_${p.last_name || student.id}`, html, `Картка_супроводу_${student.id}_${selectedMonth}`);
  }

  function draw() {
    const [yStr, mStr] = selectedMonth.split('-');
    const monthMeta = {
      year: Number(yStr) || now.getFullYear(),
      month: Number(mStr) || (now.getMonth() + 1),
      monthName: UA_MONTHS[(Number(mStr) || (now.getMonth() + 1)) - 1] || ''
    };

    const currentGroup = groups.find(g => g.group_code === selectedGroupCode) || null;
    const subjects = currentGroup ? getGroupSubjects(currentGroup) : BASE_SUBJECTS;
    if (!subjects.includes(selectedSubject)) {
      selectedSubject = subjects[0] || BASE_SUBJECTS[0];
    }

    const curator = currentGroup ? getCuratorForGroup(currentGroup.group_code) : null;
    const gStudents = currentGroup ? getGroupStudents(currentGroup.group_code) : [];
    const dates = currentGroup ? getMonthDates(currentGroup.group_code, selectedSubject, selectedMonth) : [];

    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    const appMap = new Map(apps.map(a => [Number(a.id), a]));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const groupOpts = groups.map(g =>
      `<option value="${escapeHtml(g.group_code)}" ${g.group_code === selectedGroupCode ? 'selected' : ''}>${escapeHtml(g.group_code)} — ${escapeHtml(g.group_name || '')}</option>`
    ).join('');

    const subjOpts = subjects.map(s =>
      `<option value="${escapeHtml(s)}" ${s === selectedSubject ? 'selected' : ''}>${escapeHtml(s)}</option>`
    ).join('');

    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <label>Навчальна група:
          <select id="jrn-group">${groupOpts || '<option value="">— групи відсутні —</option>'}</select>
        </label>
        <label>Навчальний предмет:
          <select id="jrn-subject">${subjOpts}</select>
        </label>
        <label>Місяць:
          <input type="month" id="jrn-month" value="${escapeHtml(selectedMonth)}" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        </label>
        <span class="sg-counter">
          Куратор: <b>${escapeHtml(curator?.curator_full_name || '— не призначено')}</b>
        </span>
      </div>
      <div class="sg-actions" style="display:flex;align-items:center;gap:8px;">
        <button type="button" class="btn small" id="btn-jrn-add-dates" ${!currentGroup ? 'disabled' : ''}>+ ДОДАТИ ДАТУ ЗАНЯТТЯ</button>
        ${statusNotice ? `<span class="badge-valid" style="font-size:11px;">${escapeHtml(statusNotice)}</span>` : ''}
        <span class="spacer"></span>
        <div class="actions">
          <button type="button" class="btn-actions" id="btn-jrn-actions">Активні дії ⋮</button>
          <div class="menu" id="jrn-menu" hidden>
            <button type="button" data-doc="report" ${!currentGroup ? 'disabled' : ''}>Доповідна записка про порушення навчальної дисципліни та систематичні пропуски</button>
            <button type="button" data-doc="sheet" ${!currentGroup ? 'disabled' : ''}>Зведена відомість обліку відвідуваності занять групи за місяць</button>
            <button type="button" data-doc="card" ${!selectedStudentId ? 'disabled' : ''}>Картка індивідуального супроводу слухача групи ризику</button>
          </div>
        </div>
      </div>
    `;

    const dateHeadersHtml = dates.map(d => `
      <th>
        <div>${escapeHtml(formatShortDateUA(d))}</div>
        <button type="button" class="btn small secondary jrn-fill-present" data-date="${escapeHtml(d)}" style="padding:1px 4px;font-size:9px;margin-top:2px;">✓ Всі Я</button>
      </th>
    `).join('');

    const rowsHtml = gStudents.map(s => {
      const p = pMap.get(Number(s.person_id)) || {};
      const isActive = s.status === 'Навчається';
      const isSelected = Number(selectedStudentId) === Number(s.id);
      const stSubj = computeStudentStats(s.id, currentGroup.group_code, selectedSubject);

      const cellsHtml = dates.map(d => {
        const rec = allAttendance.find(r =>
          Number(r.student_id) === Number(s.id) &&
          r.subject_name === selectedSubject &&
          r.lesson_date === d
        );
        const code = rec?.status || '';
        const badgeClass = code === 'Я' ? 'jrn-badge-p'
          : code === 'Н/Я' ? 'jrn-badge-a'
          : code === 'ХВ' ? 'jrn-badge-s' : '';
        const badgeHtml = code ? `<span class="${badgeClass}">${escapeHtml(code)}</span>` : '';
        return `<td class="jrn-cell ${!isActive ? 'disabled' : ''}" data-stu-id="${escapeHtml(s.id)}" data-date="${escapeHtml(d)}">${badgeHtml}</td>`;
      }).join('');

      const progressPct = Math.min(100, Math.round((stSubj.attendedHours / 90) * 100));
      const riskHtml = stSubj.isRisk
        ? '<span class="jrn-risk-badge">Група ризику</span>'
        : '<span class="badge-valid">Норма</span>';

      const inactiveTag = !isActive
        ? `<span style="color:#757575;font-size:10px;"> [${escapeHtml(s.status)}${s.status_date ? ` ${escapeHtml(formatDateUA(s.status_date))}` : ''}]</span>`
        : '';

      const reqHours = getSubjectRequiredHours(currentGroup, selectedSubject);
      const dynamicProgressPct = Math.min(100, Math.round((stSubj.attendedHours / Math.max(1, reqHours)) * 100));

      return `
        <tr class="${!isActive ? 'inactive' : ''} ${isSelected ? 'selected' : ''} ${stSubj.isRisk && isActive ? 'jrn-row-risk' : ''}">
          <td class="check-col">
            <input type="checkbox" class="jrn-row-chk" data-stu-id="${escapeHtml(s.id)}" ${isSelected ? 'checked' : ''}>
          </td>
          <td class="jrn-col-name">
            <button type="button" class="person-link" data-person-id="${escapeHtml(s.person_id)}">${escapeHtml(personName(p))}</button>
            ${inactiveTag}
            ${renderTenDayBadge(s)}
          </td>
          ${cellsHtml}
          <td class="jrn-col-sum">
            <div><b>${stSubj.attendedHours} / ${reqHours} год.</b></div>
            <div class="jrn-progress"><span style="width:${dynamicProgressPct}%;"></span></div>
          </td>
          <td class="jrn-col-name">
            <button type="button" class="person-link" data-person-id="${escapeHtml(s.person_id)}">${escapeHtml(personName(p))}</button>
            ${inactiveTag}
            ${renderTenDayBadge(s)}
          </td>
          ${cellsHtml}
          <td class="jrn-col-sum">
            <div><b>${stSubj.attendedHours} / 90 год.</b></div>
            <div class="jrn-progress"><span style="width:${progressPct}%;"></span></div>
          </td>
          <td class="jrn-col-sum"><b>${stSubj.absentHours}</b></td>
          <td class="jrn-col-sum">${stSubj.sickHours}</td>
          <td class="jrn-col-sum">
            ${stSubj.attendancePct !== null ? `<b>${stSubj.attendancePct}%</b> ` : '— '}
            ${riskHtml}
          </td>
        </tr>`;
    }).join('') || `<tr><td colspan="${dates.length + 6}" style="text-align:center;padding:14px;">У вибраній групі слухачі відсутні.</td></tr>`;

    const gridWrap = document.createElement('div');
    gridWrap.className = 'sched-grid-wrap';
    gridWrap.innerHTML = `
      <table class="sched-table jrn-table">
        <thead>
          <tr>
            <th class="check-col"></th>
            <th class="sched-col-name">ПІБ слухача</th>
            ${dateHeadersHtml}
            <th class="sched-col-sum">Відвідано (Я, год.)</th>
            <th class="sched-col-sum">Пропуски (Н/Я, год.)</th>
            <th class="sched-col-sum">Хвороба (ХВ, год.)</th>
            <th class="sched-col-sum">% відвідув. та Ризик</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;

    workspace.replaceChildren(titleEl, toolbar, gridWrap);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    toolbar.querySelector('#jrn-group').addEventListener('change', e => {
      selectedGroupCode = e.target.value;
      sessionStorage.setItem('selected_journal_group', selectedGroupCode);
      selectedStudentId = null;
      statusNotice = '';
      draw();
    });

    toolbar.querySelector('#jrn-subject').addEventListener('change', e => {
      selectedSubject = e.target.value;
      statusNotice = '';
      draw();
    });

    toolbar.querySelector('#jrn-month').addEventListener('change', e => {
      if (!e.target.value) return;
      selectedMonth = e.target.value;
      statusNotice = '';
      draw();
    });

    toolbar.querySelector('#btn-jrn-add-dates')?.addEventListener('click', () => {
      if (currentGroup) openAddLessonDatesModal(currentGroup, selectedSubject);
    });

    const menuBtn = toolbar.querySelector('#btn-jrn-actions');
    const menu = toolbar.querySelector('#jrn-menu');
    menuBtn.addEventListener('click', e => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
    });

    menu.querySelectorAll('button[data-doc]').forEach(btn => {
      btn.addEventListener('click', () => {
        menu.hidden = true;
        if (!currentGroup) return;
        const docType = btn.dataset.doc;
        if (docType === 'report') {
          openReportModal(currentGroup, selectedSubject, monthMeta, pMap, appMap, curator);
        } else if (docType === 'sheet') {
          printMonthlyAttendanceSheet(currentGroup, selectedSubject, monthMeta, pMap, curator);
        } else if (docType === 'card') {
          const st = gStudents.find(x => Number(x.id) === Number(selectedStudentId));
          if (st) printStudentSupportCard(st, currentGroup, pMap, curator);
        }
      });
    });

    gridWrap.querySelectorAll('.jrn-row-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const id = Number(chk.dataset.stuId);
        selectedStudentId = chk.checked ? id : null;
        draw();
      });
    });

    gridWrap.querySelectorAll('.jrn-cell:not(.disabled)').forEach(td => {
      td.addEventListener('click', async () => {
        const stuId = Number(td.dataset.stuId);
        const lessonDate = td.dataset.date;
        const student = gStudents.find(s => Number(s.id) === stuId);
        if (!student || student.status !== 'Навчається') return;

        const existing = allAttendance.find(r =>
          Number(r.student_id) === stuId &&
          r.subject_name === selectedSubject &&
          r.lesson_date === lessonDate
        );

        const cycle = ['', 'Я', 'Н/Я', 'ХВ'];
        const nextCode = cycle[(cycle.indexOf(existing?.status || '') + 1) % cycle.length];

        if (!nextCode) {
          if (existing?.id) {
            await supabase.from('attendance_records').delete().eq('id', existing.id);
            allAttendance = allAttendance.filter(r => r.id !== existing.id);
          }
          statusNotice = '';
          draw();
          return;
        }

        const payload = {
          student_id: stuId,
          group_code: currentGroup.group_code,
          subject_name: selectedSubject,
          lesson_date: lessonDate,
          status: nextCode,
          academic_hours: HOURS_PER_LESSON
        };

        const { data: saved, error } = await supabase
          .from('attendance_records')
          .upsert(payload, { onConflict: 'student_id,subject_name,lesson_date' })
          .select()
          .single();
        if (error) {
          alert(`Помилка збереження відвідуваності: ${error.message}`);
          return;
        }

        allAttendance = allAttendance.filter(r =>
          !(Number(r.student_id) === stuId && r.subject_name === selectedSubject && r.lesson_date === lessonDate)
        );
        allAttendance.push(saved || payload);

        if (nextCode === 'Я') {
          const person = pMap.get(Number(student.person_id));
          const released = await confirmAttendanceStartIfNeeded(student, person, lessonDate);
          if (released) {
            statusNotice = `Слухача ${personName(person)} знято з 10-денного контролю за відміткою «Я» (${formatDateUA(lessonDate)}).`;
          }
        }
        draw();
      });
    });

    gridWrap.querySelectorAll('.jrn-fill-present').forEach(btn => {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        const lessonDate = btn.dataset.date;
        if (!currentGroup) return;

        const batch = [];
        let releasedNames = [];
        for (const student of gStudents) {
          if (student.status !== 'Навчається') continue;
          const existing = allAttendance.find(r =>
            Number(r.student_id) === Number(student.id) &&
            r.subject_name === selectedSubject &&
            r.lesson_date === lessonDate
          );
          if (existing?.status) continue;
          batch.push({
            student_id: student.id,
            group_code: currentGroup.group_code,
            subject_name: selectedSubject,
            lesson_date: lessonDate,
            status: 'Я',
            academic_hours: HOURS_PER_LESSON
          });
        }

        if (batch.length === 0) return;

        const { data: savedRows, error } = await supabase
          .from('attendance_records')
          .upsert(batch, { onConflict: 'student_id,subject_name,lesson_date' })
          .select();
        if (error) {
          alert(`Помилка масового заповнення: ${error.message}`);
          return;
        }

        for (const item of (savedRows || batch)) {
          allAttendance = allAttendance.filter(r =>
            !(Number(r.student_id) === Number(item.student_id) && r.subject_name === selectedSubject && r.lesson_date === lessonDate)
          );
          allAttendance.push(item);
          const student = gStudents.find(s => Number(s.id) === Number(item.student_id));
          if (student) {
            const person = pMap.get(Number(student.person_id));
            const released = await confirmAttendanceStartIfNeeded(student, person, lessonDate);
            if (released) releasedNames.push(personName(person));
          }
        }

        if (releasedNames.length > 0) {
          statusNotice = `Знято з 10-денного контролю (${releasedNames.length}): ${releasedNames.join(', ')}.`;
        } else {
          statusNotice = `Виставлено «Я» для активних слухачів на ${formatShortDateUA(lessonDate)}.`;
        }
        draw();
      });
    });
  }

  await loadData();
  draw();
}
