import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BarChart2,
  Check,
  ChevronRight,
  Heart,
  Library,
  LogOut,
  Mail,
  Pencil,
  Phone,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { useApp } from "../hooks/useApp";
import { userAvatar } from "../utils/song";
import ImagePicker from "../components/ImagePicker";
import UserAvatar from "../components/UserAvatar";
import { LANGUAGES, toggleLanguage } from "../utils/languages";

const EMPTY_FORM = { name: "", email: "", phone: "", preferred_languages: [] };

function validateProfile(values) {
  const errors = {};
  const name = values.name.trim();
  const email = values.email.trim();
  const phone = values.phone.trim();

  if (!name) errors.name = "Full name is required.";
  else if (name.length < 2) errors.name = "Name must be at least 2 characters.";
  else if (name.length > 60) errors.name = "Name must be 60 characters or fewer.";

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = "Enter a valid email address, e.g. you@gmail.com.";
  }

  if (phone && !/^[+]?[\d\s().-]{6,20}$/.test(phone)) {
    errors.phone = "Enter a valid phone number (digits, spaces, +, - or brackets).";
  }

  if (!Array.isArray(values.preferred_languages) || values.preferred_languages.length === 0) {
    errors.preferred_languages = "Choose at least one preferred language.";
  }

  return errors;
}

export default function ProfileScreen() {
  const {
    currentUser,
    updateProfile,
    logout,
    toast,
    navigate,
    setProfileOpen,
    likedSongs,
    playlists,
  } = useApp();

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [avatar, setAvatar] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const scroller = document.querySelector(".screen-scroll");
    if (scroller) scroller.scrollTop = 0;
  }, []);

  const name = currentUser?.name || currentUser?.username || "Listener";
  const email = currentUser?.email || "";
  const phone = currentUser?.phone || currentUser?.phone_number || "";

  const close = () => setProfileOpen(false);

  const go = (page) => {
    setProfileOpen(false);
    navigate(page);
  };

  const startEdit = () => {
    setForm({
      name: currentUser?.name || currentUser?.username || "",
      email,
      phone,
      preferred_languages: Array.isArray(currentUser?.preferred_languages)
        ? currentUser.preferred_languages
        : [],
    });
    setAvatar(userAvatar(currentUser) || "");
    setErrors({});
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setErrors({});
  };

  const updateField = (field) => (e) => {
    const value = e.target.value;
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const nextErrors = validateProfile(form);
    const cleanErrors = Object.fromEntries(
      Object.entries(nextErrors).filter(([, message]) => Boolean(message))
    );
    setErrors(cleanErrors);
    if (Object.keys(cleanErrors).length) return;

    setSaving(true);
    try {
      const result = await updateProfile({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        avatar_url: avatar.trim(),
        preferred_languages: form.preferred_languages,
      });
      setEditing(false);
      toast(
        result?.synced ? "Profile updated" : "Profile saved on this device",
        "success"
      );
    } catch (err) {
      toast(err.message || "Could not update profile", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await logout();
  };

  return (
    <div className="profile-page">
      <div className="screen-top">
        <button className="btn-icon" aria-label="Back" onClick={close}>
          <ArrowLeft size={20} />
        </button>
        <h1 className="screen-heading">Profile</h1>
      </div>

      <div className="profile-layout">
        <div className="profile-col">
          <div className="profile-card">
            <UserAvatar user={currentUser} className="avatar-btn profile-avatar" />
            <div className="profile-info">
              <div className="section-title profile-name">{name}</div>
              {email ? (
                <div className="sub-title profile-contact-line">{email}</div>
              ) : (
                <div className="sub-title profile-contact-line">No email added</div>
              )}
              {phone && <div className="sub-title profile-contact-line">{phone}</div>}
            </div>
          </div>

          <div className="stat-grid">
            <div className="stat-card">
              <div className="sub-title">Liked Songs</div>
              <div className="stat-value">{likedSongs.length}</div>
            </div>
            <div className="stat-card">
              <div className="sub-title">Playlists</div>
              <div className="stat-value">{playlists.length}</div>
            </div>
          </div>

          <div className="profile-links">
            <button className="profile-link" onClick={() => go("insights")}>
              <span className="profile-link-label">
                <BarChart2 size={18} color="var(--accent)" /> Insights
              </span>
              <ChevronRight size={18} color="var(--text-secondary)" />
            </button>
            <button className="profile-link" onClick={() => go("liked")}>
              <span className="profile-link-label">
                <Heart size={18} color="var(--accent)" /> Liked Songs
              </span>
              <ChevronRight size={18} color="var(--text-secondary)" />
            </button>
            <button className="profile-link" onClick={() => go("library")}>
              <span className="profile-link-label">
                <Library size={18} color="var(--accent)" /> Library
              </span>
              <ChevronRight size={18} color="var(--text-secondary)" />
            </button>
            {currentUser?.is_admin && (
              <button className="profile-link admin-link" onClick={() => go("admin")}>
                <span className="profile-link-label">
                  <ShieldCheck size={18} color="var(--accent)" /> Admin Panel
                </span>
                <ChevronRight size={18} color="var(--text-secondary)" />
              </button>
            )}
          </div>
        </div>

        <div className="profile-col">
          <section className="panel account-card" aria-label="Account details">
            <div className="account-head">
              <h2 className="section-title">Account details</h2>
              {!editing && (
                <button className="link-action account-edit-btn" onClick={startEdit}>
                  <Pencil size={14} className="link-action-icon" /> Edit profile
                </button>
              )}
            </div>

            {editing ? (
              <form className="account-form" onSubmit={handleSave} noValidate>
                <div className="form-field">
                  <span className="form-label">Profile photo</span>
                  <ImagePicker
                    value={avatar}
                    onChange={setAvatar}
                    label="Profile photo"
                    shape="round"
                    hint="Upload a JPG, PNG or WebP up to 1.5 MB, or paste an image URL."
                  />
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="profile-name">
                    Full name
                  </label>
                  <input
                    id="profile-name"
                    className="input-field"
                    type="text"
                    autoComplete="name"
                    placeholder="Your name"
                    value={form.name}
                    onChange={updateField("name")}
                    aria-invalid={Boolean(errors.name)}
                    aria-describedby={errors.name ? "profile-name-error" : undefined}
                  />
                  {errors.name && (
                    <span id="profile-name-error" className="form-error" role="alert">
                      {errors.name}
                    </span>
                  )}
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="profile-email">
                    Email address
                  </label>
                  <input
                    id="profile-email"
                    className="input-field"
                    type="email"
                    autoComplete="email"
                    placeholder="you@gmail.com"
                    value={form.email}
                    onChange={updateField("email")}
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={errors.email ? "profile-email-error" : undefined}
                  />
                  {errors.email ? (
                    <span id="profile-email-error" className="form-error" role="alert">
                      {errors.email}
                    </span>
                  ) : (
                    <span className="form-hint">Used for sign-in and account recovery.</span>
                  )}
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="profile-phone">
                    Phone number
                  </label>
                  <input
                    id="profile-phone"
                    className="input-field"
                    type="tel"
                    autoComplete="tel"
                    placeholder="+1 555 123 4567"
                    value={form.phone}
                    onChange={updateField("phone")}
                    aria-invalid={Boolean(errors.phone)}
                    aria-describedby={errors.phone ? "profile-phone-error" : undefined}
                  />
                  {errors.phone ? (
                    <span id="profile-phone-error" className="form-error" role="alert">
                      {errors.phone}
                    </span>
                  ) : (
                    <span className="form-hint">Optional — used for account notifications.</span>
                  )}
                </div>

                <div className="form-field">
                  <span className="form-label">Preferred languages</span>
                  <div className="language-chips" role="group" aria-label="Preferred languages">
                    {LANGUAGES.map((lang) => {
                      const active = form.preferred_languages.includes(lang);
                      return (
                        <button
                          key={lang}
                          type="button"
                          className={`language-chip${active ? " active" : ""}`}
                          aria-pressed={active}
                          disabled={saving}
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              preferred_languages: toggleLanguage(prev.preferred_languages, lang),
                            }))
                          }
                        >
                          {lang}
                        </button>
                      );
                    })}
                  </div>
                  {errors.preferred_languages ? (
                    <span className="form-error" role="alert">{errors.preferred_languages}</span>
                  ) : (
                    <span className="form-hint">Home and search use these languages.</span>
                  )}
                </div>

                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={cancelEdit}
                    disabled={saving}
                  >
                    <X size={16} /> Cancel
                  </button>
                  <button type="submit" className="btn btn-accent" disabled={saving}>
                    <Check size={16} /> {saving ? "Saving..." : "Save changes"}
                  </button>
                </div>
              </form>
            ) : (
              <dl className="account-list">
                <div className="account-row">
                  <dt className="account-label">
                    <User size={16} /> Full name
                  </dt>
                  <dd className="account-value">{name}</dd>
                </div>
                <div className="account-row">
                  <dt className="account-label">
                    <Mail size={16} /> Email
                  </dt>
                  <dd className={`account-value${email ? "" : " empty"}`}>
                    {email || "Not added yet"}
                  </dd>
                </div>
                <div className="account-row">
                  <dt className="account-label">
                    <Phone size={16} /> Phone
                  </dt>
                  <dd className={`account-value${phone ? "" : " empty"}`}>
                    {phone || "Not added yet"}
                  </dd>
                </div>
                <div className="account-row">
                  <dt className="account-label">
                    <Library size={16} /> Languages
                  </dt>
                  <dd className="account-value">
                    {Array.isArray(currentUser?.preferred_languages) && currentUser.preferred_languages.length
                      ? currentUser.preferred_languages.join(", ")
                      : "Not set yet"}
                  </dd>
                </div>
              </dl>
            )}
          </section>

          <button
            className="btn btn-secondary btn-block profile-logout"
            onClick={handleLogout}
          >
            <LogOut size={18} /> Log out
          </button>
        </div>
      </div>
    </div>
  );
}
