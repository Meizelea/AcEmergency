import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminLayout from '../components/header';
import { performLogout } from '../utils/logout';
import { 
  User, 
  Mail, 
  MapPin, 
  Phone,
  Key, 
  ShieldCheck, 
  CheckCircle, 
  AlertCircle, 
  Save, 
  Lock, 
  Loader2,
  Info,
  X,
  Eye,
  EyeOff,
  RefreshCw,
  LogOut,
  Pencil,
  AtSign
} from 'lucide-react';

const API_BASE = 'https://api.aksyon.online';
const CACHE_KEY_PROFILE = 'cache_admin_profile_v2';

// Robust check across all possible superuser / privileged admin indicators
const checkIsPrivileged = (userObj) => {
  if (!userObj) {
    const storedSuperuser = localStorage.getItem('is_superuser');
    const storedRole = localStorage.getItem('user_role');
    if (storedSuperuser === 'true' || storedSuperuser === true) return true;
    if (storedRole && String(storedRole).toUpperCase().includes('PRIVILEGED')) return true;
    return false;
  }

  if (userObj.is_superuser || userObj.is_privileged || userObj.is_staff_superuser) {
    return true;
  }

  const roleStr = String(userObj.role || userObj.user_type || userObj.user_role || '').toUpperCase();
  if (roleStr.includes('PRIVILEGED') || roleStr.includes('SUPER') || roleStr === 'SUPERADMIN') {
    return true;
  }

  return false;
};

export default function AdminProfilePage() {
  const navigate = useNavigate();

  const [profile, setProfile] = useState(() => {
    try {
      const cached = sessionStorage.getItem(CACHE_KEY_PROFILE);
      if (cached) return JSON.parse(cached);
      const stored = localStorage.getItem('ac_user');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  // Refs keep the fetch function stable. If fetchAdminProfile depended on `profile`,
  // every successful fetch would create a new function and re-trigger the effect
  // below, causing an endless loop of /api/users/me/ requests.
  const profileRef = useRef(profile);
  const lastFetchRef = useRef(0);
  const inFlightRef = useRef(false);

  const [loading, setLoading] = useState(() => !profile);
  const [isSyncing, setIsSyncing] = useState(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false); // the profile is read-only until "Edit Info" is clicked
  const [feedback, setFeedback] = useState({ error: '', success: '', info: '' });

  // Calculate privilege state dynamically
  const isPrivilegedRole = checkIsPrivileged(profile);

  // Profile Form State
  const [adminData, setAdminData] = useState({
    id: profile?.id || null,
    username: profile?.username || '',
    email: profile?.email || '',
    first_name: profile?.first_name || '',
    last_name: profile?.last_name || '',
    contact_number: profile?.contact_number || profile?.phone_number || '',
    assigned_barangay: profile?.assigned_barangay || profile?.residential_barangay || '',
    role: isPrivilegedRole ? 'PRIVILEGED ADMIN' : 'ADMIN',
    is_staff: true,
    is_superuser: isPrivilegedRole,
  });

  // Keep adminData updated when profile changes
  useEffect(() => {
    if (profile) {
      const isPriv = checkIsPrivileged(profile);
      setAdminData(prev => ({
        ...prev,
        id: profile.id || prev.id,
        username: profile.username || prev.username,
        email: profile.email || prev.email,
        first_name: profile.first_name || prev.first_name,
        last_name: profile.last_name || prev.last_name,
        contact_number: profile.contact_number || profile.phone_number || prev.contact_number,
        assigned_barangay: profile.assigned_barangay || profile.residential_barangay || prev.assigned_barangay,
        role: isPriv ? 'PRIVILEGED ADMIN' : 'ADMIN',
        is_superuser: isPriv,
      }));
    }
  }, [profile]);

  // First and last name shown as one "Name" (e.g. "System Administrator")
  // Regular admins always see their contact number. The built-in privileged admin has none, so the field is hidden for it.
  const showContact = !isPrivilegedRole || Boolean(adminData.contact_number);

  const fullName = `${adminData.first_name} ${adminData.last_name}`.trim() || adminData.username || 'System Administrator';

  // Password Form State
  const [passwordForm, setPasswordForm] = useState({
    current_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });
  const [passwordError, setPasswordError] = useState('');

  const getAuthHeaders = useCallback(() => {
    const rawToken = localStorage.getItem('ac_token') || '';
    const cleanToken = rawToken.replace(/^(Token|Bearer)\s+/i, '').trim();
    return cleanToken 
      ? { 'Authorization': `Token ${cleanToken}`, 'Content-Type': 'application/json' }
      : { 'Content-Type': 'application/json' };
  }, []);

  // LOGOUT WORKFLOW (shared with the sidebar logout in components/header.jsx).
  // The button first asks "Are you sure?"; the session only ends after the admin confirms.
  const handleLogout = () => {
    setIsLogoutConfirmOpen(false);
    performLogout(navigate);
  };

  const syncProfileState = useCallback((userObj) => {
    const isPriv = checkIsPrivileged(userObj);
    const resolvedRole = isPriv ? 'PRIVILEGED ADMIN' : 'ADMIN';
    const resolvedBarangay = userObj.assigned_barangay || userObj.residential_barangay || '';

    const formattedData = {
      id: userObj.id || null,
      username: userObj.username || '',
      email: userObj.email || '',
      first_name: userObj.first_name || '',
      last_name: userObj.last_name || '',
      contact_number: userObj.contact_number || userObj.phone_number || '',
      assigned_barangay: resolvedBarangay,
      role: resolvedRole,
      is_staff: true,
      is_superuser: isPriv,
    };

    setAdminData(formattedData);
    profileRef.current = userObj;
    setProfile(userObj);
    sessionStorage.setItem(CACHE_KEY_PROFILE, JSON.stringify(userObj));
    localStorage.setItem('ac_user', JSON.stringify(userObj));
  }, []);

  // 1. Fetch Profile Data strictly isolated to this page
  const fetchAdminProfile = useCallback(async (silent = false) => {
    if (inFlightRef.current) return; // never run two fetches at once
    inFlightRef.current = true;

    if (!silent && !profileRef.current) setLoading(true);
    setIsSyncing(true);

    try {
      let res = await fetch(`${API_BASE}/api/users/me/`, {
        headers: getAuthHeaders(),
      });

      // Only fall back when the route itself is missing
      if (res.status === 404) {
        res = await fetch(`${API_BASE}/api/auth/me/`, {
          headers: getAuthHeaders(),
        });
      }

      if (res.ok) {
        const userObj = await res.json();
        syncProfileState(userObj);
      }
    } catch (err) {
      console.error('Error fetching admin profile:', err);
      if (!profileRef.current) {
        setFeedback({ error: 'Failed to synchronize live profile data.', success: '', info: '' });
      }
    } finally {
      lastFetchRef.current = Date.now();
      inFlightRef.current = false;
      setLoading(false);
      setIsSyncing(false);
    }
  }, [getAuthHeaders, syncProfileState]);

  // Fetch once on mount, and again when the tab regains focus (at most every 30s)
  useEffect(() => {
    const hasCache = Boolean(sessionStorage.getItem(CACHE_KEY_PROFILE));
    fetchAdminProfile(hasCache);

    const handleFocus = () => {
      if (Date.now() - lastFetchRef.current < 30000) return;
      fetchAdminProfile(true);
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [fetchAdminProfile]);

  // Handle local isolated sync click
  const handleLocalSync = (e) => {
    e.stopPropagation();
    e.preventDefault();
    sessionStorage.removeItem(CACHE_KEY_PROFILE);
    fetchAdminProfile(false);
  };

  // Leave edit mode and throw away unsaved changes
  const handleCancelEdit = () => {
    setIsEditing(false);
    setAdminData(prev => ({
      ...prev,
      email: profile?.email || '',
      contact_number: profile?.contact_number || profile?.phone_number || ''
    }));
  };

  // 2. Profile Update Workflow (only the email is editable)
  const handleProfileUpdate = async (e) => {
    e.preventDefault();
    if (!isPrivilegedRole || !isEditing) return;

    setSavingDetails(true);
    setFeedback({ error: '', success: '', info: '' });

    try {
      if (!adminData.id) {
        throw new Error('User ID missing. Please refresh or re-authenticate.');
      }

      const payload = {
        email: adminData.email.trim(),
        ...(showContact ? { contact_number: adminData.contact_number.trim() } : {}),
      };

      const primaryUrl = isPrivilegedRole
        ? `${API_BASE}/api/users/privileged-admin/${adminData.id}/`
        : `${API_BASE}/api/users/admin/${adminData.id}/`;

      let res = await fetch(primaryUrl, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        res = await fetch(`${API_BASE}/api/users/me/`, {
          method: 'PATCH',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const message = typeof errData === 'object' 
          ? Object.values(errData).flat().join(' ') 
          : 'Server rejected profile updates.';
        throw new Error(message);
      }

      const updatedUser = await res.json().catch(() => ({}));
      syncProfileState({ ...profile, ...payload, ...updatedUser });
      setIsEditing(false);

      setFeedback({
        error: '',
        success: 'Officer profile details updated successfully.',
        info: '',
      });
    } catch (err) {
      console.error('Update error:', err);
      setFeedback({ error: err.message || 'Unable to update profile.', success: '', info: '' });
    } finally {
      setSavingDetails(false);
    }
  };

  // 3. Password Change Workflow
  const handlePasswordChangeSubmit = async (e) => {
    e.preventDefault();
    setPasswordError('');

    if (passwordForm.new_password !== passwordForm.confirm_password) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }

    if (passwordForm.new_password.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }

    setChangingPassword(true);

    try {
      const endpoints = [
        `${API_BASE}/api/users/change-password/`,
        `${API_BASE}/api/users/password/change/`,
        `${API_BASE}/api/auth/change-password/`
      ];

      let res = null;
      let errData = {};

      for (const url of endpoints) {
        res = await fetch(url, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            current_password: passwordForm.current_password,
            new_password: passwordForm.new_password,
          }),
        });

        if (res.ok) break;
        errData = await res.json().catch(() => ({}));
      }

      if (!res || !res.ok) {
        const errMsg = errData.current_password || errData.new_password || errData.detail || 'Password update failed. Check your current password.';
        throw new Error(Array.isArray(errMsg) ? errMsg.join(' ') : errMsg);
      }

      setIsPasswordModalOpen(false);
      setPasswordForm({ current_password: '', new_password: '', confirm_password: '' });
      setShowPasswords({ current: false, new: false, confirm: false });
      setFeedback({
        error: '',
        success: 'Password changed successfully.',
        info: '',
      });
    } catch (err) {
      setPasswordError(err.message || 'Password update failed.');
    } finally {
      setChangingPassword(false);
    }
  };

  const readOnlyInputClass =
    'w-full pl-9 pr-3 py-2 bg-gray-100 border border-gray-200 rounded-xl text-xs text-gray-500 font-medium cursor-not-allowed';

  return (
    <AdminLayout>
      <div className="min-h-screen bg-[#f3f4f6] p-6 lg:p-10 font-sans text-gray-800 space-y-6">
        
        {/* Top Header Banner */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-black tracking-tight text-gray-900 flex items-center gap-2">
              <ShieldCheck className="text-[#b32d2d]" size={24} />
              ADMINISTRATOR PROFILE
            </h1>
            <p className="text-xs text-gray-500 mt-0.5">
              Manage command center access, contact records, and dispatch clearance.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleLocalSync}
              disabled={isSyncing}
              className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={isSyncing ? "animate-spin text-[#b32d2d]" : ""} /> {isSyncing ? "Refreshing..." : "Refresh"}
            </button>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-xs font-bold shadow-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              COMMAND POST AUTHENTICATED
            </div>
          </div>
        </div>

        {/* Feedback Messages */}
        {feedback.error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-semibold shadow-xs">
            <AlertCircle size={16} className="shrink-0" /> {feedback.error}
          </div>
        )}
        {feedback.success && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-semibold shadow-xs">
            <CheckCircle size={16} className="shrink-0" /> {feedback.success}
          </div>
        )}
        {feedback.info && (
          <div className="bg-blue-50 border border-blue-200 text-blue-700 px-4 py-3 rounded-xl flex items-center gap-3 text-xs font-semibold shadow-xs">
            <Info size={16} className="shrink-0" /> {feedback.info}
          </div>
        )}

        {/* ROW 1: USER BADGE (LEFT) & OFFICER PROFILE FORM (RIGHT) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          
          {/* Top Left: Admin Identity Badge */}
          <div className="lg:col-span-4 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm text-center flex flex-col justify-between h-full">
            
            {/* Centered Avatar and Name Area */}
            <div className="flex-1 flex flex-col items-center justify-center py-4">
              <div className="relative w-24 h-24 mx-auto mb-4">
                <div className="w-full h-full rounded-full bg-[#b32d2d]/10 border-2 border-[#b32d2d] flex items-center justify-center text-[#b32d2d]">
                  <User size={44} />
                </div>
                <div className="absolute bottom-0 right-0 p-1.5 bg-emerald-500 border-2 border-white rounded-full text-white" title="Verified Active">
                  <ShieldCheck size={14} />
                </div>
              </div>

              {loading ? (
                <div className="flex justify-center py-2">
                  <Loader2 className="animate-spin text-[#b32d2d]" size={18} />
                </div>
              ) : (
                <h2 className="text-base font-black text-gray-900">{fullName}</h2>
              )}
            </div>

            {/* Access Role & Assigned Station */}
            <div className="pt-4 border-t border-gray-100 flex flex-col gap-2.5 text-xs text-left">
              <div className="flex justify-between items-center text-gray-500">
                <span className="font-semibold text-gray-400 uppercase text-[10px]">Access Role</span>
                <span className="px-2.5 py-0.5 rounded-full bg-red-50 text-[#b32d2d] font-bold text-[10px] tracking-wider uppercase">
                  {adminData.role}
                </span>
              </div>
              <div className="flex justify-between items-center text-gray-500">
                <span className="font-semibold text-gray-400 uppercase text-[10px]">Assigned Station</span>
                <span className="font-medium text-gray-800 text-right">
                  {adminData.assigned_barangay ? `Brgy. ${adminData.assigned_barangay}` : 'Central Command'}
                </span>
              </div>
            </div>

            {/* Card Bottom Logout Button (asks for confirmation first) */}
            <button
              onClick={() => setIsLogoutConfirmOpen(true)}
              className="mt-4 w-full py-2 bg-red-50 hover:bg-red-100 text-[#b32d2d] border border-red-200 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
            >
              <LogOut size={14} /> Terminate Session (Logout)
            </button>
          </div>

          {/* Top Right: Officer Profile Information Form */}
          <div className="lg:col-span-8 bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden flex flex-col justify-between h-full">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                <User size={16} className="text-[#b32d2d]" /> Officer Profile Information
              </h2>

              {isPrivilegedRole && !isEditing ? (
                <button
                  type="button"
                  onClick={() => { setFeedback({ error: '', success: '', info: '' }); setIsEditing(true); }}
                  className="flex items-center gap-1.5 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 px-3 py-1.5 rounded-xl text-xs font-bold shadow-xs transition-all active:scale-95 cursor-pointer"
                >
                  <Pencil size={13} /> Edit Info
                </button>
              ) : (
                <span className="text-[11px] text-gray-400 font-medium">Auto-synced with station logs</span>
              )}
            </div>

            <form onSubmit={handleProfileUpdate} className="p-6 space-y-4 flex-1 flex flex-col justify-between">
              <div className="space-y-4">
                {/* Name (first + last name as one) */}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Name</label>
                  <div className="relative">
                    <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      disabled
                      value={fullName}
                      className={readOnlyInputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Username (moved here from the identity card) */}
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Username</label>
                    <div className="relative">
                      <AtSign size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        disabled
                        value={adminData.username}
                        className={readOnlyInputClass}
                      />
                    </div>
                  </div>

                  {/* Email (the only editable field, and only after "Edit Info") */}
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Email Address</label>
                    <div className="relative">
                      <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="email"
                        disabled={!isEditing}
                        value={adminData.email}
                        onChange={(e) => setAdminData({ ...adminData, email: e.target.value })}
                        placeholder="admin@aksyon.online"
                        className={`w-full pl-9 pr-3 py-2 border rounded-xl text-xs font-medium ${
                          isEditing
                            ? "bg-white border-[#b32d2d]/40 text-gray-800 focus:outline-none focus:border-[#b32d2d] cursor-text"
                            : "bg-gray-100 border-gray-200 text-gray-500 cursor-not-allowed"
                        }`}
                      />
                    </div>
                  </div>
                </div>

                <div className={`grid grid-cols-1 gap-4 ${showContact ? 'sm:grid-cols-2' : ''}`}>
                  {showContact && (
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Contact Number</label>
                      <div className="relative">
                        <Phone size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                          type="text"
                          disabled={!isEditing}
                          value={isEditing ? adminData.contact_number : (adminData.contact_number || 'No phone set')}
                          onChange={(e) => setAdminData({ ...adminData, contact_number: e.target.value })}
                          placeholder="09171234567"
                          className={`w-full pl-9 pr-3 py-2 border rounded-xl text-xs font-medium ${
                            isEditing
                              ? "bg-white border-[#b32d2d]/40 text-gray-800 focus:outline-none focus:border-[#b32d2d] cursor-text"
                              : "bg-gray-100 border-gray-200 text-gray-500 cursor-not-allowed"
                          }`}
                        />
                      </div>
                    </div>
                  )}

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Assigned Barangay Jurisdiction</label>
                  <div className="relative">
                    <MapPin size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      disabled
                      value={adminData.assigned_barangay ? `Brgy. ${adminData.assigned_barangay}` : 'Central Command Station (All Areas)'}
                      className={readOnlyInputClass}
                    />
                  </div>
                  <span className="text-[10px] text-gray-400 mt-1 block">Barangay jurisdiction can only be modified by the System Superadmin.</span>
                </div>
                </div>
              </div>

              {isPrivilegedRole && isEditing && (
                <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    disabled={savingDetails}
                    className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingDetails}
                    className="flex items-center gap-1.5 bg-[#b32d2d] hover:bg-[#962626] text-white px-5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    {savingDetails ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />}
                    Save
                  </button>
                </div>
              )}
            </form>
          </div>

        </div>

        {/* ROW 2: SYSTEM PERMISSIONS (LEFT) & SECURITY PASSPHRASE (RIGHT) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          
          {/* Bottom Left: System Permissions Summary Card */}
          <div className="lg:col-span-4 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm flex flex-col justify-center h-full">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-3 flex items-center gap-2">
              <Lock size={14} className="text-[#b32d2d]" /> System Permissions
            </h3>
            <ul className="space-y-2 text-xs text-gray-600">
              <li className="flex items-center gap-2">
                <CheckCircle size={14} className="text-emerald-500" /> Full Incident Dispatch Clearance
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle size={14} className="text-emerald-500" /> Emergency Units Operational Control
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle size={14} className="text-emerald-500" /> Public Broadcast Authority
              </li>
            </ul>
          </div>

          {/* Bottom Right: Security & Access Passphrase Card */}
          <div className="lg:col-span-8 bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden flex flex-col justify-between h-full">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                <Key size={16} className="text-[#b32d2d]" /> Security & Access Passphrase
              </h2>
            </div>

            <div className="p-6 flex flex-col justify-between flex-1">
              <p className="text-xs text-gray-600 mb-4 leading-relaxed">
                Update your administrative account password directly.
              </p>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsPasswordModalOpen(true)}
                  className="flex items-center gap-2 bg-gray-800 hover:bg-black text-white px-4 py-2.5 rounded-xl text-xs font-bold transition-all active:scale-95 shadow-xs cursor-pointer"
                >
                  <Lock size={14} />
                  Change Password
                </button>
              </div>
            </div>
          </div>

        </div>

      </div>

      {/* LOGOUT CONFIRMATION MODAL */}
      {isLogoutConfirmOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[100] p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 flex flex-col items-center text-center">
            <div className="p-3 bg-red-50 text-[#b32d2d] rounded-full mb-4">
              <LogOut size={28} />
            </div>

            <h3 className="font-extrabold text-base text-gray-900 mb-1">Log out?</h3>
            <p className="text-xs text-gray-500 font-medium mb-6 leading-relaxed">
              Are you sure you want to log out? You will need to sign in again to access the dashboard.
            </p>

            <div className="flex items-center gap-2 w-full">
              <button
                type="button"
                onClick={() => setIsLogoutConfirmOpen(false)}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-all active:scale-95 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold text-xs rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                Yes, Log Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PASSWORD CHANGE MODAL */}
      {isPasswordModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-[#b32d2d] px-6 py-4 flex items-center justify-between text-white">
              <div className="flex items-center gap-2">
                <Key size={18} />
                <h3 className="font-bold text-sm tracking-tight">Update Admin Password</h3>
              </div>
              <button onClick={() => setIsPasswordModalOpen(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handlePasswordChangeSubmit} className="p-6 space-y-4 text-xs">
              {passwordError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl font-semibold flex items-center gap-2">
                  <AlertCircle size={15} /> {passwordError}
                </div>
              )}

              {/* Current Password Field */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Current Password</label>
                <div className="relative">
                  <input
                    type={showPasswords.current ? "text" : "password"}
                    required
                    value={passwordForm.current_password}
                    onChange={(e) => setPasswordForm({ ...passwordForm, current_password: e.target.value })}
                    placeholder="Enter current password..."
                    className="w-full p-2.5 pr-10 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#b32d2d]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords(prev => ({ ...prev, current: !prev.current }))}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    {showPasswords.current ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* New Password Field */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Enter new password</label>
                <div className="relative">
                  <input
                    type={showPasswords.new ? "text" : "password"}
                    required
                    value={passwordForm.new_password}
                    onChange={(e) => setPasswordForm({ ...passwordForm, new_password: e.target.value })}
                    placeholder="At least 8 characters..."
                    className="w-full p-2.5 pr-10 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#b32d2d]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords(prev => ({ ...prev, new: !prev.new }))}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    {showPasswords.new ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Re-enter New Password Field */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Re-enter new password</label>
                <div className="relative">
                  <input
                    type={showPasswords.confirm ? "text" : "password"}
                    required
                    value={passwordForm.confirm_password}
                    onChange={(e) => setPasswordForm({ ...passwordForm, confirm_password: e.target.value })}
                    placeholder="Re-enter new password..."
                    className="w-full p-2.5 pr-10 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#b32d2d]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords(prev => ({ ...prev, confirm: !prev.confirm }))}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    {showPasswords.confirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="flex gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsPasswordModalOpen(false)}
                  className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={changingPassword}
                  className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold rounded-xl shadow-xs disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {changingPassword && <Loader2 className="animate-spin" size={14} />}
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </AdminLayout>
  );
}