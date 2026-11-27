import { useEffect, useState } from "react";
import { api } from "./data";
import { CompetitionPanel } from "./competition";
type User = { id: number; name: string; email: string; role: string };
type Run = (work: () => Promise<void>) => void;
type Course = { id: number; title: string; description: string; teacher: string; teacher_id: number; materials_count: number; students: number[] };
type StudentOption = { id: number; name: string; email: string };

export function Admin({
  run,
  note,
}: {
  run: Run;
  note: (text: string) => void;
}) {
  return (
    <>
      <CompetitionPanel run={run} />
      <h2>إعدادات الذكاء الاصطناعي</h2>
      <p className="admin-hint">
        إدارة الحسابات والمساقات انتقلت إلى أزرار الشريط الجانبي (المساقات / الطلاب / المدرسين).
      </p>
    </>
  );
}

/* ===== reusable modal ===== */
function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="admin-modal-backdrop" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <header className="admin-modal-head">
          <h3>{title}</h3>
          <button className="admin-modal-close" onClick={onClose} aria-label="إغلاق">✕</button>
        </header>
        <div className="admin-modal-body">{children}</div>
      </div>
    </div>
  );
}

function StudentPicker({
  users,
  selected,
  onChange,
  label,
}: {
  users: User[];
  selected: number[];
  onChange: (ids: number[]) => void;
  label: string;
}) {
  const [search, setSearch] = useState("");
  const students = users.filter((u) => u.role === "student");
  const filtered = students.filter((u) =>
    (u.name + " " + u.email).toLowerCase().includes(search.toLowerCase()),
  );
  const toggle = (id: number) => {
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  const selectAll = () => onChange(filtered.map((u) => u.id));
  const clearAll = () => onChange([]);
  return (
    <div className="student-picker">
      <div className="student-picker-head">
        <span className="student-picker-label">{label}</span>
        <span className="admin-stat">{selected.length} / {students.length}</span>
      </div>
      <input
        className="admin-search student-picker-search"
        placeholder="بحث عن طالب (اسم أو بريد)..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="student-picker-actions">
        <button type="button" className="admin-btn" onClick={selectAll}>تحديد المفلتر</button>
        <button type="button" className="admin-btn" onClick={clearAll}>إلغاء التحديد</button>
      </div>
      <div className="student-picker-list">
        {filtered.map((u) => (
          <label key={u.id} className={"student-picker-item " + (selected.includes(u.id) ? "chosen" : "")}>
            <input
              type="checkbox"
              checked={selected.includes(u.id)}
              onChange={() => toggle(u.id)}
            />
            <span className="sp-name">{u.name}</span>
            <span className="sp-email" dir="ltr">{u.email}</span>
          </label>
        ))}
        {!filtered.length && <p className="admin-empty">لا توجد نتائج.</p>}
      </div>
    </div>
  );
}

export function Courses({
  run,
  refresh,
  note,
}: {
  run: Run;
  refresh: () => Promise<void>;
  note: (text: string) => void;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [search, setSearch] = useState("");
  const [newStudents, setNewStudents] = useState<number[]>([]);
  const [editing, setEditing] = useState<Course | null>(null);
  const [deleting, setDeleting] = useState<Course | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editTeacher, setEditTeacher] = useState<number | "">("");
  const [editStudents, setEditStudents] = useState<number[]>([]);

  const load = async () => {
    setUsers(await api("/admin/users"));
    setCourses(await api("/admin/courses"));
  };
  useEffect(() => {
    run(load);
  }, []);
  const filtered = courses.filter((c) =>
    (c.title + " " + c.teacher + " " + c.description).toLowerCase().includes(search.toLowerCase()),
  );

  const openEdit = (c: Course) => {
    setEditing(c);
    setEditTitle(c.title);
    setEditDesc(c.description);
    setEditTeacher(c.teacher_id);
    setEditStudents(c.students ?? []);
  };

  return (
    <>
      <header className="admin-page-head">
        <h1>المساقات</h1>
        <span className="admin-stat">{courses.length} مساق</span>
      </header>

      <form
        className="admin-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          run(async () => {
            await api("/admin/courses", "POST", {
              title: data.get("title"),
              description: data.get("description"),
              teacher_id: Number(data.get("teacher_id")),
              students: newStudents,
            });
            await load();
            await refresh();
            form.reset();
            setNewStudents([]);
            note("تم إنشاء المساق وتسجيل الطلاب المختارين.");
          });
        }}
      >
        <h2>إنشاء مساق جديد</h2>
        <div className="admin-form-grid">
          <label>
            عنوان المساق
            <input name="title" required placeholder="مثال: أساسيات SQL" />
          </label>
          <label>
            المدرّس
            <select name="teacher_id" required>
              <option value="">اختر المدرّس</option>
              {users
                .filter((u) => u.role === "teacher")
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label>
          الوصف
          <textarea name="description" required rows={3} placeholder="وصف مختصر للمساق" />
        </label>
        <StudentPicker users={users} selected={newStudents} onChange={setNewStudents} label="الطلاب المسجّلون" />
        <button className="admin-primary">إنشاء المساق</button>
      </form>

      <div className="admin-toolbar">
        <input
          className="admin-search"
          placeholder="بحث في المساقات..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="admin-grid">
        {filtered.map((c) => (
          <article className="admin-card" key={c.id}>
            <div className="admin-card-head">
              <span className="admin-badge admin-badge-course">مساق</span>
              <span className="admin-id">#{c.id}</span>
            </div>
            <h3>{c.title}</h3>
            <p className="admin-desc">{c.description}</p>
            <div className="admin-meta">
              <span>👨‍🏫 {c.teacher}</span>
              <span>📄 {c.materials_count} مواد</span>
            </div>
            <div className="admin-actions">
              <button className="admin-btn admin-btn-edit" onClick={() => openEdit(c)}>
                ✏️ تعديل
              </button>
              <button className="admin-btn admin-btn-delete" onClick={() => setDeleting(c)}>
                🗑 حذف
              </button>
            </div>
          </article>
        ))}
      </div>
      {!filtered.length && <p className="admin-empty">لا توجد مساقات مطابقة.</p>}

      {/* Edit modal */}
      <Modal open={!!editing} title="تعديل المساق" onClose={() => setEditing(null)}>
        <form
          className="admin-modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing) return;
            run(async () => {
              await api("/admin/courses/" + editing.id, "PATCH", {
                title: editTitle,
                description: editDesc,
                teacher_id: Number(editTeacher),
                students: editStudents,
              });
              await load();
              await refresh();
              setEditing(null);
              note("تم تحديث المساق.");
            });
          }}
        >
          <label>
            العنوان
            <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </label>
          <label>
            الوصف
            <textarea value={editDesc} onChange={(e) => setEditDesc(e.target.value)} required rows={3} />
          </label>
          <label>
            المدرّس
            <select value={editTeacher} onChange={(e) => setEditTeacher(Number(e.target.value))} required>
              <option value="">اختر المدرّس</option>
              {users
                .filter((u) => u.role === "teacher")
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </label>
          <StudentPicker users={users} selected={editStudents} onChange={setEditStudents} label="الطلاب المسجّلون" />
          <div className="admin-modal-actions">
            <button type="submit" className="admin-primary">حفظ</button>
            <button type="button" className="admin-btn" onClick={() => setEditing(null)}>إلغاء</button>
          </div>
        </form>
      </Modal>

      {/* Delete modal */}
      <Modal open={!!deleting} title="تأكيد الحذف" onClose={() => setDeleting(null)}>
        <p>هل أنت متأكد من حذف المساق «{deleting?.title}»؟ لا يمكن التراجع.</p>
        <div className="admin-modal-actions">
          <button
            className="admin-btn admin-btn-delete"
            onClick={() => {
              if (!deleting) return;
              run(async () => {
                await api("/admin/courses/" + deleting.id, "DELETE");
                await load();
                await refresh();
                setDeleting(null);
                note("تم حذف المساق.");
              });
            }}
          >
            حذف
          </button>
          <button className="admin-btn" onClick={() => setDeleting(null)}>إلغاء</button>
        </div>
      </Modal>
    </>
  );
}

function UserManagement({
  run,
  note,
  roleFilter,
  title,
  emoji,
}: {
  run: Run;
  note: (text: string) => void;
  roleFilter: "student" | "teacher";
  title: string;
  emoji: string;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<User | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const load = async () => setUsers(await api("/admin/users"));
  useEffect(() => {
    run(load);
  }, []);
  const filtered = users
    .filter((u) => u.role === roleFilter)
    .filter((u) =>
      (u.name + " " + u.email).toLowerCase().includes(search.toLowerCase()),
    );
  const isStudent = roleFilter === "student";

  const openEdit = (u: User) => {
    setEditing(u);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditPassword("");
  };

  return (
    <>
      <header className="admin-page-head">
        <h1>{title}</h1>
        <span className="admin-stat">
          {filtered.length} / {users.filter((u) => u.role === roleFilter).length} {isStudent ? "طالب" : "مدرّس"}
        </span>
      </header>

      <form
        className="admin-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = Object.fromEntries(new FormData(form));
          (data as any).role = roleFilter;
          run(async () => {
            await api("/admin/users", "POST", data);
            await load();
            form.reset();
            note(`تم إنشاء ${isStudent ? "الطالب" : "المدرّس"}.`);
          });
        }}
      >
        <h2>إنشاء {isStudent ? "طالب جديد" : "مدرّس جديد"}</h2>
        <div className="admin-form-grid">
          <label>
            الاسم
            <input name="name" required placeholder={isStudent ? "اسم الطالب" : "اسم المدرّس"} />
          </label>
          <label>
            البريد الإلكتروني
            <input dir="ltr" name="email" type="email" required placeholder="example@manara.test" />
          </label>
          <label>
            كلمة المرور (12+)
            <input
              dir="ltr"
              name="password"
              type="password"
              minLength={12}
              required
              placeholder="••••••••••••"
            />
          </label>
        </div>
        <button className="admin-primary">
          {isStudent ? "إضافة طالب" : "إضافة مدرّس"}
        </button>
      </form>

      <div className="admin-toolbar">
        <input
          className="admin-search"
          placeholder={"بحث في " + (isStudent ? "الطلاب" : "المدرّسين") + "..."}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="admin-grid">
        {filtered.map((u) => (
          <article className="admin-card" key={u.id}>
            <div className="admin-card-head">
              <span className={"admin-badge " + (isStudent ? "admin-badge-student" : "admin-badge-teacher")}>
                {isStudent ? "طالب" : "مدرّس"}
              </span>
              <span className="admin-id">#{u.id}</span>
            </div>
            <div className="admin-avatar">{emoji}</div>
            <h3>{u.name}</h3>
            <p className="admin-email" dir="ltr">{u.email}</p>
            <div className="admin-actions">
              <button className="admin-btn admin-btn-edit" onClick={() => openEdit(u)}>
                ✏️ تعديل
              </button>
              <button className="admin-btn admin-btn-reset" onClick={() => { setResetting(u); setNewPassword(""); }}>
                🔑 إعادة تعيين كلمة المرور
              </button>
              <button className="admin-btn admin-btn-delete" onClick={() => setDeleting(u)}>
                🗑 حذف
              </button>
            </div>
          </article>
        ))}
      </div>
      {!filtered.length && (
        <p className="admin-empty">لا توجد حسابات مطابقة.</p>
      )}

      {/* Edit modal */}
      <Modal open={!!editing} title={"تعديل " + (isStudent ? "الطالب" : "المدرّس")} onClose={() => setEditing(null)}>
        <form
          className="admin-modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing) return;
            run(async () => {
              const fields: Record<string, string> = { name: editName, email: editEmail };
              if (editPassword.trim()) fields.password = editPassword;
              await api("/admin/users/" + editing.id, "PATCH", fields);
              await load();
              setEditing(null);
              note("تم تحديث الحساب.");
            });
          }}
        >
          <label>
            الاسم
            <input value={editName} onChange={(e) => setEditName(e.target.value)} required />
          </label>
          <label>
            البريد الإلكتروني
            <input dir="ltr" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} required />
          </label>
          <label>
            كلمة مرور جديدة (اتركها فارغة للإبقاء)
            <input dir="ltr" type="password" value={editPassword} onChange={(e) => setEditPassword(e.target.value)} minLength={12} />
          </label>
          <div className="admin-modal-actions">
            <button type="submit" className="admin-primary">حفظ</button>
            <button type="button" className="admin-btn" onClick={() => setEditing(null)}>إلغاء</button>
          </div>
        </form>
      </Modal>

      {/* Password reset modal */}
      <Modal open={!!resetting} title={"إعادة تعيين كلمة المرور — " + (resetting?.name ?? "")} onClose={() => setResetting(null)}>
        <form
          className="admin-modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!resetting) return;
            if (newPassword.length < 12) {
              alert("كلمة المرور يجب أن تكون 12 أحرف على الأقل.");
              return;
            }
            run(async () => {
              await api("/admin/users/" + resetting.id, "PATCH", {
                name: resetting.name,
                email: resetting.email,
                password: newPassword,
              });
              await load();
              setResetting(null);
              setNewPassword("");
              note("تم إعادة تعيين كلمة المرور.");
            });
          }}
        >
          <label>
            كلمة المرور الجديدة
            <input
              dir="ltr"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={12}
              required
              placeholder="••••••••••••"
            />
          </label>
          <div className="admin-modal-actions">
            <button type="submit" className="admin-primary">إعادة تعيين</button>
            <button type="button" className="admin-btn" onClick={() => setResetting(null)}>إلغاء</button>
          </div>
        </form>
      </Modal>

      {/* Delete modal */}
      <Modal open={!!deleting} title="تأكيد الحذف" onClose={() => setDeleting(null)}>
        <p>هل أنت متأكد من حذف «{deleting?.name}»؟ لا يمكن التراجع.</p>
        <div className="admin-modal-actions">
          <button
            className="admin-btn admin-btn-delete"
            onClick={() => {
              if (!deleting) return;
              run(async () => {
                await api("/admin/users/" + deleting.id, "DELETE");
                await load();
                setDeleting(null);
                note("تم حذف الحساب.");
              });
            }}
          >
            حذف
          </button>
          <button className="admin-btn" onClick={() => setDeleting(null)}>إلغاء</button>
        </div>
      </Modal>
    </>
  );
}

export function Students(props: { run: Run; note: (text: string) => void }) {
  return <UserManagement {...props} roleFilter="student" title="الطلاب" emoji="🎓" />;
}

export function Teachers(props: { run: Run; note: (text: string) => void }) {
  return <UserManagement {...props} roleFilter="teacher" title="المدرّسون" emoji="👨‍🏫" />;
}
