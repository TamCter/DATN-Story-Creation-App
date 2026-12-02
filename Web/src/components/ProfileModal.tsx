import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  LogOut,
  Mail,
  Network,
  Save,
  User as UserIcon,
  X,
} from 'lucide-react';
import { webApi } from '../services/api';
import type { AuthUser } from '../types/story';
import { isValidStrongPassword } from './AuthModal';

interface ProfileModalProps {
  open: boolean;
  user: AuthUser | null;
  onClose: () => void;
  onUserUpdated: (user: AuthUser, token?: string) => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  user,
  onClose,
  onUserUpdated,
  onLogout,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'profile' | 'security'>('profile');
  const [penName, setPenName] = useState('');
  const [favoriteGenre, setFavoriteGenre] = useState('');
  const [bio, setBio] = useState('');
  const [stats, setStats] = useState<{
    projectCount: number;
    chapterCount: number;
    nodeCount: number;
  } | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const touchedRef = useRef({ penName: false, favoriteGenre: false, bio: false });
  const saveGenRef = useRef(0);

  useEffect(() => {
    if (!open || !user) return;
    touchedRef.current = { penName: false, favoriteGenre: false, bio: false };
    setActiveTab('profile');
    setPenName(user.penName || '');
    setFavoriteGenre(user.favoriteGenre || '');
    setBio(user.bio || '');
    setStats(user.stats || null);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setError('');
    setSuccessMsg('');

    let cancelled = false;
    const capturedSaveGen = saveGenRef.current;
    void webApi
      .getMe()
      .then((res) => {
        if (cancelled || saveGenRef.current !== capturedSaveGen || !res.success || !res.data?.user) {
          return;
        }
        const fresh = res.data.user;
        if (!touchedRef.current.penName) setPenName(fresh.penName || '');
        if (!touchedRef.current.favoriteGenre) setFavoriteGenre(fresh.favoriteGenre || '');
        if (!touchedRef.current.bio) setBio(fresh.bio || '');
        if (fresh.stats) setStats(fresh.stats);
        onUserUpdated(fresh);
      })
      .catch(() => {
        // Giữ thông tin user hiện tại nếu mất kết nối tạm thời
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  if (!open || !user) return null;

  const initial = (penName.trim() || user.penName || 'T').charAt(0).toUpperCase();
  const joinedDate = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const cleanPenName = penName.trim();
    if (cleanPenName.length < 2 || cleanPenName.length > 50) {
      setError('Bút danh phải từ 2 đến 50 ký tự.');
      return;
    }
    if (bio.trim().length > 300) {
      setError('Giới thiệu bản thân không được vượt quá 300 ký tự.');
      return;
    }

    setSavingProfile(true);
    try {
      const res = await webApi.updateProfile({
        penName: cleanPenName,
        bio: bio.trim(),
        favoriteGenre: favoriteGenre.trim(),
      });
      if (!res.success || !res.data?.user) {
        setError(res.message || 'Không thể cập nhật hồ sơ.');
        return;
      }
      saveGenRef.current += 1;
      onUserUpdated({ ...res.data.user, stats: stats || res.data.user.stats }, res.data.token);
      setSuccessMsg('Đã lưu thay đổi hồ sơ tác giả.');
      onNotify('Đã cập nhật hồ sơ tài khoản!');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Lỗi kết nối khi cập nhật hồ sơ.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!currentPassword) {
      setError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (!isValidStrongPassword(newPassword)) {
      setError('Mật khẩu mới phải có ít nhất 8 ký tự, bao gồm cả chữ cái và chữ số.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('Mật khẩu mới nhập lại không trùng khớp.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Mật khẩu mới phải khác mật khẩu hiện tại.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await webApi.changePassword({
        currentPassword,
        newPassword,
      });
      if (!res.success) {
        setError(res.message || 'Không thể đổi mật khẩu.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setSuccessMsg('Đổi mật khẩu thành công!');
      onNotify('Đã cập nhật mật khẩu mới!');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Lỗi kết nối khi đổi mật khẩu.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{
          maxWidth: 560,
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: '50%',
                background: 'var(--accent-soft, rgba(229,169,60,0.16))',
                border: '1.5px solid var(--accent)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 20,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {initial}
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: 17, lineHeight: 1.3, wordBreak: 'break-word' }}>
                {user.penName}
              </h3>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  marginTop: 2,
                  flexWrap: 'wrap',
                }}
              >
                <Mail size={12} />
                <span style={{ wordBreak: 'break-all' }}>{user.email}</span>
                {joinedDate && (
                  <span style={{ color: 'var(--text-muted)' }}>· Tham gia {joinedDate}</span>
                )}
              </div>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Đóng">
            <X size={16} />
          </button>
        </div>

        {/* Account Stats */}
        {stats && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 8,
            }}
          >
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--accent)' }}>
                {stats.projectCount}
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <BookOpen size={11} /> Dự án
              </div>
            </div>
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 700 }}>{stats.chapterCount}</div>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <FileText size={11} /> Chương
              </div>
            </div>
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 700, color: '#42b883' }}>
                {stats.nodeCount}
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Network size={11} /> Thực thể
              </div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="mode-switcher" style={{ width: '100%' }}>
          <button
            type="button"
            className={`mode-btn ${activeTab === 'profile' ? 'active' : ''}`}
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => {
              setActiveTab('profile');
              setError('');
              setSuccessMsg('');
            }}
          >
            <UserIcon size={13} /> Hồ sơ tác giả
          </button>
          <button
            type="button"
            className={`mode-btn ${activeTab === 'security' ? 'active' : ''}`}
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => {
              setActiveTab('security');
              setError('');
              setSuccessMsg('');
            }}
          >
            <KeyRound size={13} /> Đổi mật khẩu
          </button>
        </div>

        {/* Alerts */}
        {error && (
          <div className="auth-error" style={{ margin: 0 }}>
            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}
        {successMsg && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              borderRadius: 8,
              fontSize: 12.5,
              background: 'rgba(66, 184, 131, 0.14)',
              border: '1px solid rgba(66, 184, 131, 0.4)',
              color: '#42b883',
            }}
          >
            <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Tab Content */}
        <div style={{ overflowY: 'auto', paddingRight: 2 }}>
          {activeTab === 'profile' ? (
            <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="outline-field">
                <label className="outline-label">Địa chỉ Gmail (cố định)</label>
                <input
                  className="text-input"
                  value={user.email}
                  disabled
                  style={{ opacity: 0.7, cursor: 'not-allowed' }}
                />
              </div>

              <div className="outline-field">
                <label className="outline-label">Bút danh hiển thị *</label>
                <input
                  className="text-input"
                  value={penName}
                  onChange={(e) => {
                    touchedRef.current.penName = true;
                    setPenName(e.target.value);
                    if (error) setError('');
                    if (successMsg) setSuccessMsg('');
                  }}
                  placeholder="Nhập bút danh của bạn (2-50 ký tự)"
                  maxLength={50}
                  disabled={savingProfile}
                />
              </div>

              <div className="outline-field">
                <label className="outline-label">Thể loại sở trường</label>
                <input
                  className="text-input"
                  value={favoriteGenre}
                  onChange={(e) => {
                    touchedRef.current.favoriteGenre = true;
                    setFavoriteGenre(e.target.value);
                    if (error) setError('');
                    if (successMsg) setSuccessMsg('');
                  }}
                  placeholder="VD: Trinh thám, Tiên hiệp, Khoa học viễn tưởng..."
                  maxLength={100}
                  disabled={savingProfile}
                />
              </div>

              <div className="outline-field">
                <label className="outline-label">
                  Giới thiệu bản thân ({bio.length}/300)
                </label>
                <textarea
                  className="text-input"
                  rows={3}
                  value={bio}
                  onChange={(e) => {
                    touchedRef.current.bio = true;
                    setBio(e.target.value);
                    if (error) setError('');
                    if (successMsg) setSuccessMsg('');
                  }}
                  placeholder="Đôi dòng giới thiệu về phong cách sáng tác hoặc dự án bạn đang theo đuổi..."
                  maxLength={300}
                  disabled={savingProfile}
                  style={{ resize: 'vertical', minHeight: 72 }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                <button type="submit" className="primary-btn" disabled={savingProfile}>
                  <Save size={14} />
                  <span>{savingProfile ? 'Đang lưu...' : 'Lưu hồ sơ'}</span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="outline-field">
                <label className="outline-label">Mật khẩu hiện tại *</label>
                <div className="auth-input-wrap">
                  <input
                    className="auth-input with-eye"
                    type={showCurrentPw ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => {
                      setCurrentPassword(e.target.value);
                      if (error) setError('');
                      if (successMsg) setSuccessMsg('');
                    }}
                    placeholder="Nhập mật khẩu đang sử dụng"
                    disabled={savingPassword}
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowCurrentPw((v) => !v)}
                  >
                    {showCurrentPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="outline-field">
                <label className="outline-label">Mật khẩu mới *</label>
                <div className="auth-input-wrap">
                  <input
                    className="auth-input with-eye"
                    type={showNewPw ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (error) setError('');
                      if (successMsg) setSuccessMsg('');
                    }}
                    placeholder="Tối thiểu 8 ký tự, gồm cả chữ và số"
                    disabled={savingPassword}
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowNewPw((v) => !v)}
                  >
                    {showNewPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 12, fontSize: 11.5, marginTop: 4, flexWrap: 'wrap' }}>
                  <span style={{ color: newPassword.length >= 8 ? '#42b883' : 'var(--text-muted)' }}>
                    {newPassword.length >= 8 ? '✓' : '•'} Tối thiểu 8 ký tự
                  </span>
                  <span style={{ color: /[a-zA-Z]/.test(newPassword) ? '#42b883' : 'var(--text-muted)' }}>
                    {/[a-zA-Z]/.test(newPassword) ? '✓' : '•'} Có chữ cái
                  </span>
                  <span style={{ color: /\d/.test(newPassword) ? '#42b883' : 'var(--text-muted)' }}>
                    {/\d/.test(newPassword) ? '✓' : '•'} Có chữ số
                  </span>
                </div>
              </div>

              <div className="outline-field">
                <label className="outline-label">Nhập lại mật khẩu mới *</label>
                <div className="auth-input-wrap">
                  <input
                    className="auth-input with-eye"
                    type={showConfirmPw ? 'text' : 'password'}
                    value={confirmNewPassword}
                    onChange={(e) => {
                      setConfirmNewPassword(e.target.value);
                      if (error) setError('');
                      if (successMsg) setSuccessMsg('');
                    }}
                    placeholder="Xác nhận mật khẩu mới"
                    disabled={savingPassword}
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowConfirmPw((v) => !v)}
                  >
                    {showConfirmPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                <button type="submit" className="primary-btn" disabled={savingPassword}>
                  <KeyRound size={14} />
                  <span>{savingPassword ? 'Đang cập nhật...' : 'Cập nhật mật khẩu'}</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            paddingTop: 10,
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <button
            type="button"
            className="icon-btn bordered"
            style={{ color: 'var(--danger)' }}
            onClick={() => {
              onClose();
              onLogout();
            }}
          >
            <LogOut size={13} /> Đăng xuất
          </button>
          <button type="button" className="icon-btn bordered" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
