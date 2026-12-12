import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  ShieldCheck, UserPlus, Search, ShieldAlert, Pencil,
  Eye, EyeOff, CheckCircle, XCircle, Phone, MapPin, X, AlertCircle, Loader2, Lock, RefreshCw, AlertTriangle
} from 'lucide-react';

import AdminLayout from '../components/header';
import { fetchAllPages } from '../utils/pagination';

// FALLBACK list of the 33 Barangays (matches the local core/choices.py).
// The page loads the list the API actually accepts (see loadBarangayChoices) and only uses
// this one if that request fails, so the dropdown always matches what the server validates.
export const ANGELES_BARANGAYS = [
  "Agapito del Rosario",
  "Amsic",
  "Anunas",
  "Balibago",
  "Capaya",
  "Claro M. Recto",
  "Cuayan",
  "Cutcut",
  "Cutud",
  "Lourdes NorthWest",
  "Lourdes Sur",
  "Lourdes Sur East",
  "Malabañas",
  "Margot",
  "Marisol",
  "Mining",
  "Pampang",
  "Pandan",
  "Pulung Bulu",
  "Pulung Cacutud",
  "Pulung Maragul",
  "Salapungan",
  "San José",
  "San Nicolas",
  "Santa Teresita",
  "Santa Trinidad",
  "Santo Cristo",
  "Santo Domingo",
  "Santo Rosario",
  "Sapalibutad",
  "Sapangbato",
  "Tabun",
  "Virgen Delos Remedios"
].map((b) => b.normalize('NFC'));

if (ANGELES_BARANGAYS.length !== 33 || new Set(ANGELES_BARANGAYS).size !== 33) {
  console.warn('ANGELES_BARANGAYS should contain 33 unique barangays, found', ANGELES_BARANGAYS.length);
}

// Aligned directly with core/choices.py AdminSuspensionReason & AdminSuspensionDetail
// (used when a privileged admin suspends a barangay admin account)
const SUSPENSION_MAPPING = {
  "misuse_of_administrative_privileges": {
    label: "Misuse of administrative privileges",
    details: [
      { value: "unauthorized_account_suspension", label: "Unauthorized suspension of accounts" },
      { value: "unauthorized_report_modification", label: "Unauthorized modification of reports" },
      { value: "abuse_of_admin_access", label: "Abuse of administrative access" }
    ]
  },
  "negligence_of_duties": {
    label: "Negligence of duties",
    details: [
      { value: "failure_to_review_reports", label: "Failure to review assigned reports" },
      { value: "failure_to_act_on_reports", label: "Repeated failure to act on assigned reports" },
      { value: "neglect_of_administrative_duties", label: "Prolonged neglect of administrative responsibilities" }
    ]
  },
  "data_privacy_violation": {
    label: "Data privacy violation",
    details: [
      { value: "unauthorized_disclosure", label: "Unauthorized disclosure of resident information" },
      { value: "unauthorized_record_access", label: "Unauthorized access to private records" },
      { value: "improper_data_handling", label: "Improper handling of personal data" }
    ]
  },
  "unauthorized_system_activity": {
    label: "Unauthorized system activity",
    details: [
      { value: "unauthorized_account_access", label: "Unauthorized account access" },
      { value: "unauthorized_system_changes", label: "Unauthorized changes to system settings" },
      { value: "credential_sharing", label: "Sharing administrative credentials" }
    ]
  },
  "falsification_of_records": {
    label: "Falsification of records",
    details: [
      { value: "alteration_of_reports", label: "Deliberate alteration of report information" },
      { value: "falsification_of_administrative_actions", label: "Falsification of administrative actions" },
      { value: "concealment_of_records", label: "Concealing or manipulating administrative records" }
    ]
  },
  "inappropriate_conduct": {
    label: "Inappropriate conduct",
    details: [
      { value: "harassment_or_threats", label: "Harassment or threatening behavior" },
      { value: "abusive_communication", label: "Abusive communication" },
      { value: "unprofessional_conduct", label: "Unprofessional conduct" }
    ]
  },
  "repeated_policy_violations": {
    label: "Repeated policy violations",
    details: [
      { value: "repeated_administrative_violations", label: "Repeated violations of administrative guidelines" },
      { value: "failure_to_follow_instructions", label: "Failure to comply with official instructions" }
    ]
  },
  "other": {
    label: "Other",
    details: [
      { value: "other_detail", label: "Other" }
    ]
  }
};

const API_BASE = import.meta.env.VITE_API_URL || 'https://api.aksyon.online';
const CACHE_KEY_ADMINS = 'cache_super_admins_v1';

const EMPTY_FORM = {
  username: '',
  email: '',
  password: '',
  confirm_password: '',
  first_name: '',
  last_name: '',
  barangay: ANGELES_BARANGAYS[0],
  contact_number: ''
};

/* ---------------------------------- helpers ---------------------------------- */

const readCachedAdmins = () => {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY_ADMINS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const parseJsonSafe = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

function formatApiError(data, fallback) {
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (data.detail) return String(data.detail);

  const parts = Object.entries(data).map(([field, messages]) => {
    const text = Array.isArray(messages)
      ? messages.join(' ')
      : typeof messages === 'object'
        ? JSON.stringify(messages)
        : String(messages);
    const label = field === 'non_field_errors' ? '' : `${field.replace(/_/g, ' ')}: `;
    return `${label}${text}`;
  });

  return parts.length ? parts.join(' | ') : fallback;
}

async function authFetch(url, options = {}) {
  const cleanToken = (localStorage.getItem('ac_token') || '').replace(/^(Token|Bearer)\s+/i, '').trim();
  if (!cleanToken) return null;

  let res = null;

  for (const prefix of ['Token', 'Bearer']) {
    res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `${prefix} ${cleanToken}`,
        ...(options.headers || {})
      }
    });

    if (res.status === 401) continue;

    if (res.status === 403) {
      const body = await parseJsonSafe(res.clone());
      const detail = String(body?.detail || '').toLowerCase();
      if (detail.includes('credentials were not provided')) continue;
    }

    return res;
  }

  return res;
}

/* ---------------------------------- page ---------------------------------- */

export default function SuperAdminPage() {
  const navigate = useNavigate();

  const [admins, setAdmins] = useState(readCachedAdmins);
  const [isLoading, setIsLoading] = useState(() => readCachedAdmins().length === 0);
  const [searchQuery, setSearchQuery] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [pageError, setPageError] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);

  const hasDataRef = useRef(admins.length > 0);

  // Modal States
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  // An existing admin record opens read-only; "Edit" unlocks the fields. A new admin is always editable.
  const [isEditing, setIsEditing] = useState(true);
  const [selectedAdmin, setSelectedAdmin] = useState(null);
  const [confirmCreate, setConfirmCreate] = useState(false);

  // Status Change Modal State
  const initialReasonKey = Object.keys(SUSPENSION_MAPPING)[0];
  const [statusModal, setStatusModal] = useState({
    isOpen: false,
    admin: null,
    reason: initialReasonKey,
    detail: SUSPENSION_MAPPING[initialReasonKey].details[0].value,
    notes: '',
    error: '',
    isSubmitting: false
  });

  // Form State
  const [formData, setFormData] = useState({ ...EMPTY_FORM });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [barangayOptions, setBarangayOptions] = useState(ANGELES_BARANGAYS);
  const [submitting, setSubmitting] = useState(false);

  const getAdminBarangay = (admin) => {
    return (
      admin?.assigned_barangay ||
      admin?.residential_barangay ||
      admin?.barangay ||
      null
    );
  };

  const getAdminContact = (admin) => {
    return admin?.contact_number || admin?.phone_number || null;
  };

  useEffect(() => {
    try {
      localStorage.removeItem(CACHE_KEY_ADMINS);
    } catch {
      /* ignore */
    }
  }, []);

  const reportFailure = useCallback(async (response, fallback) => {
    if (!response || response.status === 401) {
      setSessionExpired(true);
      setPageError('Your session has expired. Please log in again.');
      return;
    }

    const data = await parseJsonSafe(response);
    setPageError(formatApiError(data, `${fallback} (${response.status}).`));
  }, []);

  // 1. Fetch Administrators List
  const fetchAdmins = useCallback(async () => {
    const cleanToken = (localStorage.getItem('ac_token') || '').replace(/^(Token|Bearer)\s+/i, '').trim();
    if (!cleanToken) {
      navigate('/login');
      return;
    }

    if (!hasDataRef.current) setIsLoading(true);
    setPermissionDenied(false);
    setPageError('');
    setSessionExpired(false);

    try {
      // The roster is short (at most one admin per barangay), so every page is loaded (50 rows per request)
      let result = await fetchAllPages(`${API_BASE}/api/users/privileged-admin/`, {}, { pageSize: 50, maxPages: 10 }, authFetch);

      if (result.status === 404) {
        result = await fetchAllPages(`${API_BASE}/api/users/admin/`, {}, { pageSize: 50, maxPages: 10 }, authFetch);
      }

      if (result.status === 403) {
        setPermissionDenied(true);
        return;
      }

      if (!result.ok) {
        await reportFailure(result.response, 'Failed to load the admin roster');
        return;
      }

      const userList = result.results;

      const barangayAdmins = userList.filter((u) => {
        const isPrivileged =
          u.is_superuser === true ||
          u.role?.toUpperCase() === 'PRIVILEGED_ADMIN' ||
          u.username === 'g2c405';

        return !isPrivileged;
      });

      setAdmins(barangayAdmins);
      hasDataRef.current = true;
      try {
        sessionStorage.setItem(CACHE_KEY_ADMINS, JSON.stringify(barangayAdmins));
      } catch {
        /* storage unavailable */
      }
    } catch (error) {
      console.error("Failed to load admin roster:", error);
      setPageError('Could not reach the server. Check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  }, [navigate, reportFailure]);

  useEffect(() => {
    fetchAdmins();
  }, [fetchAdmins]);

  // Load the barangay choices the API actually accepts (DRF OPTIONS metadata)
  useEffect(() => {
    let cancelled = false;

    const loadBarangayChoices = async () => {
      try {
        let res = await authFetch(`${API_BASE}/api/users/privileged-admin/register/`, { method: 'OPTIONS' });
        if (res && res.status === 404) {
          res = await authFetch(`${API_BASE}/api/users/admin/`, { method: 'OPTIONS' });
        }
        if (!res || !res.ok) return;

        const meta = await parseJsonSafe(res);
        const choices = meta?.actions?.POST?.assigned_barangay?.choices;
        const values = Array.isArray(choices)
          ? choices.map((c) => c.value).filter((v) => typeof v === 'string' && v)
          : [];

        if (!cancelled && values.length > 0) setBarangayOptions(values);
      } catch {
        /* keep the fallback list */
      }
    };

    loadBarangayChoices();
    return () => { cancelled = true; };
  }, []);

  // Always a value the dropdown really offers
  const selectedBarangay = barangayOptions.includes(formData.barangay)
    ? formData.barangay
    : barangayOptions[0];

  // Builds the form values for an existing admin
  const buildFormFromAdmin = (admin) => {
    const rawBrgy = getAdminBarangay(admin) || '';
    const currentBrgy =
      barangayOptions.find((b) => b.normalize('NFC') === rawBrgy.normalize('NFC')) || null;
    return {
      username: admin.username || '',
      email: admin.email || '',
      password: '',
      confirm_password: '',
      first_name: admin.first_name || '',
      last_name: admin.last_name || '',
      barangay: currentBrgy || barangayOptions[0],
      contact_number: getAdminContact(admin) || ''
    };
  };

  // Modal Openers
  const openCreateModal = () => {
    setModalMode('create');
    setIsEditing(true);
    setShowPassword(false);
    setShowConfirmPassword(false);
    setConfirmCreate(false);
    setFormData({ ...EMPTY_FORM, barangay: barangayOptions[0] });
    setFormError('');
    setIsModalOpen(true);
  };

  // An existing admin opens in read-only view mode (use the Edit button to change it)
  const openEditModal = (admin) => {
    setModalMode('edit');
    setIsEditing(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
    setConfirmCreate(false);
    setSelectedAdmin(admin);
    setFormData(buildFormFromAdmin(admin));
    setFormError('');
    setIsModalOpen(true);
  };

  // Leave edit mode without saving: restore the saved values and go back to the read-only view
  const cancelEditing = () => {
    if (selectedAdmin) setFormData(buildFormFromAdmin(selectedAdmin));
    setShowPassword(false);
    setShowConfirmPassword(false);
    setFormError('');
    setIsEditing(false);
  };

  const openStatusConfirmModal = (admin) => {
    const defaultReason = Object.keys(SUSPENSION_MAPPING)[0];
    setStatusModal({
      isOpen: true,
      admin: admin,
      reason: defaultReason,
      detail: SUSPENSION_MAPPING[defaultReason].details[0].value,
      notes: '',
      error: '',
      isSubmitting: false
    });
  };

  // Handle reason dropdown change & update available details dropdown automatically
  const handleReasonChange = (newReason) => {
    const availableDetails = SUSPENSION_MAPPING[newReason]?.details || [];
    setStatusModal(prev => ({
      ...prev,
      reason: newReason,
      detail: availableDetails[0]?.value || '',
      error: ''
    }));
  };

  // 2. Create / Update Admin Record
  const validateForm = () => {
    const phoneDigitsOnly = formData.contact_number.replace(/\D/g, '');
    if (phoneDigitsOnly.length !== 11) {
      return 'Contact number must be exactly 11 digits (e.g., 09171234567).';
    }
    if ((modalMode === 'create' || formData.password) &&
        formData.password !== formData.confirm_password) {
      return 'Passwords do not match.';
    }
    return '';
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (!isEditing) return; // read-only view: nothing to submit
    setFormError('');
    const err = validateForm();
    if (err) {
      setFormError(err);
      return;
    }
    if (modalMode === 'create') {
      setConfirmCreate(true); // ask for confirmation first
      return;
    }
    saveAdmin();
  };

  const saveAdmin = async () => {
    setConfirmCreate(false);
    setFormError('');
    const phoneDigitsOnly = formData.contact_number.replace(/\D/g, '');
    setSubmitting(true);

    try {
      const isEdit = modalMode === 'edit';
      const payload = {
        username: formData.username,
        email: formData.email,
        first_name: formData.first_name,
        last_name: formData.last_name,
        assigned_barangay: selectedBarangay,
        residential_barangay: selectedBarangay,
        barangay: selectedBarangay,
        contact_number: phoneDigitsOnly
      };

      if (formData.password && formData.password.trim() !== '') {
        payload.password = formData.password;
      }

      const primaryUrl = isEdit
        ? `${API_BASE}/api/users/privileged-admin/${selectedAdmin.id}/`
        : `${API_BASE}/api/users/privileged-admin/register/`;

      const fallbackUrl = isEdit
        ? `${API_BASE}/api/users/admin/${selectedAdmin.id}/`
        : `${API_BASE}/api/users/admin/`;

      const options = {
        method: isEdit ? 'PATCH' : 'POST',
        body: JSON.stringify(payload)
      };

      let response = await authFetch(primaryUrl, options);

      if (response && response.status === 404) {
        response = await authFetch(fallbackUrl, options);
      }

      if (!response) {
        setFormError('You are not logged in. Please log in again.');
        return;
      }

      if (!response.ok) {
        const errorData = await parseJsonSafe(response);

        if (response.status === 401) {
          setFormError('Your session has expired. Please log in again, then retry.');
        } else if (response.status === 403) {
          setFormError(formatApiError(errorData, 'You do not have permission to do this.'));
        } else {
          setFormError(formatApiError(errorData, `Request failed (${response.status}).`));
        }
        return;
      }

      setIsModalOpen(false);
      fetchAdmins();
    } catch (err) {
      console.error(err);
      setFormError('Could not reach the server. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // 3. Toggle Status Active / Disabled (strictly enforced by backend AccountStatusUpdateMixin)
  const handleExecuteStatusToggle = async (e) => {
    e.preventDefault();
    const admin = statusModal.admin;
    if (!admin) return;

    const currentActiveState = admin.is_active ?? true;
    const isDisabling = currentActiveState === true;

    if (isDisabling) {
      if (!statusModal.reason) {
        setStatusModal(prev => ({ ...prev, error: 'A primary suspension reason is required.' }));
        return;
      }
      if (!statusModal.detail) {
        setStatusModal(prev => ({ ...prev, error: 'A specific suspension detail is required.' }));
        return;
      }
      if (statusModal.detail === 'other_detail' && !statusModal.notes.trim()) {
        setStatusModal(prev => ({ ...prev, error: 'Please explain the reason when selecting Other.' }));
        return;
      }
    }

    setStatusModal(prev => ({ ...prev, isSubmitting: true, error: '' }));
    setPageError('');
    setSessionExpired(false);

    try {
      const payload = {
        is_active: !currentActiveState
      };

      if (isDisabling) {
        payload.suspension_reason = statusModal.reason;
        payload.suspension_detail = statusModal.detail;
        payload.suspension_notes = statusModal.notes.trim();
      }

      const options = {
        method: 'PATCH',
        body: JSON.stringify(payload)
      };

      let response = await authFetch(`${API_BASE}/api/users/privileged-admin/${admin.id}/`, options);

      if (response && response.status === 404) {
        response = await authFetch(`${API_BASE}/api/users/admin/${admin.id}/`, options);
      }

      if (response && response.ok) {
        const updatedUser = await response.json();
        setAdmins((prev) => {
          const updatedAdmins = prev.map((a) =>
            a.id === admin.id ? { ...a, ...updatedUser } : a
          );
          try {
            sessionStorage.setItem(CACHE_KEY_ADMINS, JSON.stringify(updatedAdmins));
          } catch {
            /* ignore */
          }
          return updatedAdmins;
        });
        setStatusModal({ isOpen: false, admin: null, reason: initialReasonKey, detail: '', notes: '', error: '', isSubmitting: false });
      } else {
        const errorData = await parseJsonSafe(response);
        setStatusModal(prev => ({ 
          ...prev, 
          error: formatApiError(errorData, 'Could not update admin status.'),
          isSubmitting: false 
        }));
      }
    } catch (error) {
      console.error("Status update error:", error);
      setStatusModal(prev => ({ 
        ...prev, 
        error: 'Could not reach the server. Check your connection and try again.',
        isSubmitting: false 
      }));
    }
  };

  // Search Filter
  const filteredAdmins = admins.filter(admin => {
    const query = searchQuery.toLowerCase();
    const fullName = `${admin.first_name || ''} ${admin.last_name || ''}`.toLowerCase();
    const username = (admin.username || '').toLowerCase();
    const brgy = (getAdminBarangay(admin) || '').toLowerCase();
    return fullName.includes(query) || username.includes(query) || brgy.includes(query);
  });

  const passwordsMismatch =
    formData.confirm_password.length > 0 && formData.confirm_password !== formData.password;

  // Field styling: editable fields are white, read-only ones are greyed out
  const fieldClass = (extra = '') =>
    `w-full border rounded-xl p-2.5 text-xs outline-none ${
      isEditing
        ? 'border-gray-200 text-gray-800 focus:border-[#b32d2d] bg-white'
        : 'border-gray-200 text-gray-600 bg-gray-50 cursor-not-allowed'
    } ${extra}`;

  const modalTitle =
    modalMode === 'create' ? 'Register New Admin' : isEditing ? 'Update Admin Record' : 'Admin Record';

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 lg:p-8 h-full overflow-y-auto bg-[#f3f4f6] font-sans flex flex-col">
        
        {/* Permission 403 Warning Banner */}
        {permissionDenied && (
          <div className="mb-6 p-4 sm:p-5 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-4 shrink-0">
            <div className="p-2.5 bg-amber-100 text-amber-800 rounded-xl shrink-0">
              <Lock size={20} />
            </div>
            <div>
              <h4 className="text-sm font-bold text-amber-900">Access Restricted to Privileged Admins</h4>
              <p className="text-xs text-amber-700 mt-1">
                Your account does not possess privileged administration permissions to view or edit the administrators directory.
              </p>
            </div>
          </div>
        )}

        {/* Page-level error banner */}
        {pageError && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 text-xs font-semibold text-red-700">
              <AlertCircle size={18} className="shrink-0" />
              <span>{pageError}</span>
            </div>
            {sessionExpired && (
              <button
                onClick={() => navigate('/login')}
                className="shrink-0 bg-[#b32d2d] hover:bg-[#8b2323] text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer"
              >
                Log in again
              </button>
            )}
          </div>
        )}

        {/* HEADER TOOLBAR */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-6 shrink-0">
          <div className="relative w-full sm:w-80">
            <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input 
              type="text" 
              placeholder="Search admin name, username, or brgy..." 
              value={searchQuery} 
              disabled={permissionDenied}
              onChange={(e) => setSearchQuery(e.target.value)} 
              className="w-full py-2.5 pl-10 pr-3 bg-white border border-gray-200 rounded-xl text-xs font-medium text-gray-700 focus:outline-none disabled:bg-gray-50 shadow-xs" 
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button 
              onClick={() => fetchAdmins()}
              disabled={isLoading || permissionDenied}
              className="flex-1 sm:flex-none bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={isLoading ? "animate-spin text-[#b32d2d]" : ""} /> 
              {isLoading ? "Refreshing..." : "Refresh Roster"}
            </button>

            <button 
              onClick={openCreateModal}
              disabled={permissionDenied}
              className="flex-1 sm:flex-none bg-[#b32d2d] hover:bg-[#8b2323] disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-all active:scale-95 cursor-pointer"
            >
              <UserPlus size={16} /> Register New Admin
            </button>
          </div>
        </div>

        {/* MASTER TABLE CONTAINER */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden flex-1 flex flex-col min-h-0">
          <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-3">
              <ShieldCheck className="text-[#b32d2d]" size={22} />
              <h2 className="font-bold text-sm sm:text-base text-gray-900 tracking-tight">System Administrators Directory</h2>
            </div>
            <span className="text-xs text-gray-400 font-medium">{filteredAdmins.length} Barangay Admins</span>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead>
                <tr className="bg-gray-50/50 border-b border-gray-100 text-gray-400 text-[11px] font-bold uppercase tracking-wider select-none">
                  <th className="py-3.5 px-4 sm:px-6 min-w-[180px]">Admin Name</th>
                  <th className="py-3.5 px-4 sm:px-6 min-w-[160px] whitespace-nowrap">Assigned Barangay</th>
                  <th className="py-3.5 px-4 sm:px-6 whitespace-nowrap">Contact Number</th>
                  <th className="py-3.5 px-4 sm:px-6 whitespace-nowrap">Status</th>
                  <th className="py-3.5 px-4 sm:px-6 text-center whitespace-nowrap w-40">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs text-gray-600">
                {isLoading ? (
                  <tr>
                    <td colSpan="5" className="py-12 text-center text-gray-400 font-medium">
                      <Loader2 className="animate-spin inline mr-2 text-[#b32d2d]" size={18} />
                      Querying administrator roster...
                    </td>
                  </tr>
                ) : permissionDenied ? (
                  <tr>
                    <td colSpan="5" className="py-12 text-center text-gray-400 font-medium">
                      403 Forbidden: Privileged admin credentials required.
                    </td>
                  </tr>
                ) : filteredAdmins.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-12 text-center text-gray-400 font-medium">
                      No barangay admin accounts found.
                    </td>
                  </tr>
                ) : (
                  filteredAdmins.map((admin) => {
                    const isActive = admin.is_active ?? true;
                    const brgy = getAdminBarangay(admin);
                    const contact = getAdminContact(admin);

                    return (
                      <tr 
                        key={admin.id} 
                        onClick={() => openEditModal(admin)}
                        className="hover:bg-gray-50/80 transition-colors cursor-pointer"
                        title="Click to view admin details"
                      >
                        <td className="py-3.5 sm:py-4 px-4 sm:px-6">
                          <div className="font-bold text-gray-800 text-sm">
                            {admin.first_name || admin.last_name ? `${admin.first_name || ''} ${admin.last_name || ''}`.trim() : admin.username}
                          </div>
                          <div className="text-[11px] text-gray-400 font-medium mt-0.5">@{admin.username}</div>
                        </td>
                        <td className="py-3.5 sm:py-4 px-4 sm:px-6 text-xs font-semibold text-gray-700 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <MapPin size={14} className="text-[#b32d2d]" />
                            <span>{brgy ? `Brgy. ${brgy}` : 'Central Command'}</span>
                          </div>
                        </td>
                        <td className="py-3.5 sm:py-4 px-4 sm:px-6 text-xs text-gray-600 font-medium whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Phone size={14} className="text-gray-400 shrink-0" />
                            <span>{contact || 'No phone set'}</span>
                          </div>
                        </td>
                        <td className="py-3.5 sm:py-4 px-4 sm:px-6 whitespace-nowrap">
                          <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 shrink-0 ${
                            isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
                          }`}>
                            {isActive ? <CheckCircle size={12} /> : <XCircle size={12} />}
                            {isActive ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                        <td className="py-3.5 sm:py-4 px-4 sm:px-6 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {isActive ? (
                            <button
                              onClick={() => openStatusConfirmModal(admin)}
                              className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] sm:text-xs uppercase tracking-tight rounded flex items-center gap-1.5 mx-auto transition-all active:scale-95 shadow-xs cursor-pointer"
                              title="Suspend this admin account"
                            >
                              <ShieldAlert size={13} /> Suspend
                            </button>
                          ) : (
                            <button
                              onClick={() => openStatusConfirmModal(admin)}
                              className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold text-[11px] sm:text-xs uppercase tracking-tight rounded flex items-center gap-1.5 mx-auto transition-all active:scale-95 shadow-xs cursor-pointer"
                              title="Re-activate this admin account"
                            >
                              <ShieldCheck size={13} /> Re-activate
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* VIEW / EDIT / CREATE MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl overflow-hidden flex flex-col max-h-[90vh] my-auto">
            <div className="p-4 sm:p-6 flex flex-col h-full overflow-y-auto">
              
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-gray-100 pb-4 mb-5 shrink-0">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck size={22} className="text-[#b32d2d]" />
                  <h3 className="font-bold text-sm sm:text-base text-gray-900">{modalTitle}</h3>
                </div>
                <X size={18} className="text-gray-400 hover:text-gray-600 cursor-pointer" onClick={() => setIsModalOpen(false)} />
              </div>

              {formError && (
                <div className="mb-4 p-3 bg-red-50 text-red-700 border border-red-200 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0">
                  <AlertCircle size={16} className="shrink-0" /> {formError}
                </div>
              )}

              {/* View / Create / Edit Form */}
              <form onSubmit={handleFormSubmit} className="space-y-4 text-xs flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">First Name</label>
                    <input 
                      type="text" 
                      required
                      readOnly={!isEditing}
                      value={formData.first_name} 
                      onChange={(e) => setFormData({ ...formData, first_name: e.target.value })}
                      className={fieldClass()} 
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">Last Name</label>
                    <input 
                      type="text" 
                      required
                      readOnly={!isEditing}
                      value={formData.last_name} 
                      onChange={(e) => setFormData({ ...formData, last_name: e.target.value })}
                      className={fieldClass()} 
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-gray-600 block mb-1">Username</label>
                  <input 
                    type="text" 
                    required
                    readOnly={!isEditing}
                    value={formData.username} 
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    className={fieldClass()} 
                  />
                </div>

                {/* Password fields only exist while creating or editing */}
                {isEditing && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-gray-600 block mb-1">
                        Password {modalMode === 'edit' && <span className="text-[10px] text-gray-400 font-normal">(leave blank to keep)</span>}
                      </label>
                      <div className="relative">
                        <input 
                          type={showPassword ? "text" : "password"} 
                          required={modalMode === 'create'}
                          value={formData.password} 
                          onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                          className="w-full border border-gray-200 rounded-xl p-2.5 pr-9 text-xs text-gray-800 outline-none focus:border-[#b32d2d]" 
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none cursor-pointer"
                          tabIndex={-1}
                        >
                          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-gray-600 block mb-1">Confirm Password</label>
                      <div className="relative">
                        <input 
                          type={showConfirmPassword ? "text" : "password"} 
                          required={modalMode === 'create' || formData.password.length > 0}
                          value={formData.confirm_password} 
                          onChange={(e) => setFormData({ ...formData, confirm_password: e.target.value })}
                          className={`w-full border rounded-xl p-2.5 pr-9 text-xs text-gray-800 outline-none focus:border-[#b32d2d] ${
                            passwordsMismatch ? 'border-red-300' : 'border-gray-200'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none cursor-pointer"
                          tabIndex={-1}
                        >
                          {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                      {passwordsMismatch && (
                        <p className="text-[10px] text-red-600 font-medium mt-1">Passwords do not match.</p>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">Assigned Barangay</label>
                    <select 
                      value={selectedBarangay} 
                      disabled={!isEditing}
                      onChange={(e) => setFormData({ ...formData, barangay: e.target.value })}
                      className={fieldClass(isEditing ? 'cursor-pointer' : '')}
                    >
                      {barangayOptions.map((brgy) => (
                        <option key={brgy} value={brgy}>{brgy}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">
                      Contact Number {isEditing && <span className="text-[10px] text-gray-400 font-normal">(11 digits)</span>}
                    </label>
                    <input 
                      type="text" 
                      required
                      readOnly={!isEditing}
                      maxLength={11}
                      placeholder="09171234567"
                      value={formData.contact_number} 
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/\D/g, '');
                        setFormData({ ...formData, contact_number: cleaned });
                      }}
                      className={fieldClass()} 
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-gray-600 block mb-1">Email Address</label>
                  <input 
                    type="email" 
                    readOnly={!isEditing}
                    value={formData.email} 
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className={fieldClass()} 
                  />
                </div>

                <div className="flex gap-2 pt-3 border-t border-gray-100">
                  {isEditing ? (
                    <>
                      <button 
                        type="button" 
                        onClick={modalMode === 'edit' ? cancelEditing : () => setIsModalOpen(false)}
                        disabled={submitting}
                        className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button 
                        type="submit" 
                        disabled={submitting}
                        className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold text-xs rounded-xl shadow-xs transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {submitting && <Loader2 className="animate-spin" size={14} />}
                        {modalMode === 'create' ? 'Create Admin Account' : 'Save Changes'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button 
                        type="button" 
                        onClick={() => setIsModalOpen(false)}
                        className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
                      >
                        Close
                      </button>
                      <button 
                        type="button" 
                        onClick={() => { setFormError(''); setIsEditing(true); }}
                        className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Pencil size={13} /> Edit
                      </button>
                    </>
                  )}
                </div>
              </form>

            </div>
          </div>
        </div>
      )}

      {/* CREATE CONFIRMATION MODAL */}
      {confirmCreate && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[110] p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 text-left">
            <div className="flex items-center gap-3 mb-4 border-b border-gray-100 pb-3">
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600">
                <AlertTriangle size={22} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-gray-900">Confirm New Admin Account</h3>
                <p className="text-[11px] text-gray-500 font-medium">Please review the details before creating.</p>
              </div>
            </div>

            <dl className="text-xs space-y-2 mb-5">
              {[
                ['Name', `${formData.first_name} ${formData.last_name}`.trim()],
                ['Username', `@${formData.username}`],
                ['Assigned Barangay', `Brgy. ${selectedBarangay}`],
                ['Contact Number', formData.contact_number],
                ['Email', formData.email || '—']
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-gray-500 font-medium">{label}</dt>
                  <dd className="font-bold text-gray-800 text-right break-all">{value}</dd>
                </div>
              ))}
            </dl>

            <div className="flex items-center gap-2 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setConfirmCreate(false)}
                disabled={submitting}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-all cursor-pointer"
              >
                Go Back
              </button>
              <button
                type="button"
                onClick={saveAdmin}
                disabled={submitting}
                className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {submitting && <Loader2 className="animate-spin" size={14} />}
                Yes, Create Account
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUSPENSION & STATUS REASON CONFIRMATION MODAL */}
      {statusModal.isOpen && statusModal.admin && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[100] p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 flex flex-col my-auto text-left">
            
            <div className="flex items-center gap-3 mb-4 border-b border-gray-100 pb-3">
              <div className={`p-2.5 rounded-xl ${
                (statusModal.admin.is_active ?? true) ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'
              }`}>
                <AlertTriangle size={22} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-gray-900">
                  {(statusModal.admin.is_active ?? true) ? 'Suspend Administrator Account' : 'Activate Administrator Account'}
                </h3>
                <p className="text-[11px] text-gray-500 font-medium">
                  Target Account: <span className="font-bold text-gray-800">@{statusModal.admin.username}</span>
                </p>
              </div>
            </div>

            {statusModal.error && (
              <div className="mb-4 p-3 bg-red-50 text-red-700 border border-red-200 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0" /> {statusModal.error}
              </div>
            )}

            <form onSubmit={handleExecuteStatusToggle} className="space-y-4 text-xs">
              {(statusModal.admin.is_active ?? true) ? (
                <>
                  {/* Primary Reason Dropdown */}
                  <div>
                    <label className="text-[11px] font-bold text-gray-700 block mb-1">
                      Primary Suspension Reason <span className="text-red-500">*</span>
                    </label>
                    <select 
                      value={statusModal.reason}
                      onChange={(e) => handleReasonChange(e.target.value)}
                      className="w-full border border-gray-200 rounded-xl p-2.5 text-xs text-gray-800 outline-none focus:border-[#b32d2d] bg-white cursor-pointer font-medium"
                    >
                      {Object.entries(SUSPENSION_MAPPING).map(([key, item]) => (
                        <option key={key} value={key}>{item.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Specific Detail Dropdown (hidden for "Other": its only detail is also "Other") */}
                  {statusModal.reason !== 'other' && (
                    <div>
                      <label className="text-[11px] font-bold text-gray-700 block mb-1">
                        Specific Detail Reason <span className="text-red-500">*</span>
                      </label>
                      <select 
                        value={statusModal.detail}
                        onChange={(e) => setStatusModal({ ...statusModal, detail: e.target.value, error: '' })}
                        className="w-full border border-gray-200 rounded-xl p-2.5 text-xs text-gray-800 outline-none focus:border-[#b32d2d] bg-white cursor-pointer font-medium"
                      >
                        {(SUSPENSION_MAPPING[statusModal.reason]?.details || []).map((detailItem) => (
                          <option key={detailItem.value} value={detailItem.value}>{detailItem.label}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Explanation / Notes Textarea */}
                  <div>
                    <label className="text-[11px] font-bold text-gray-700 block mb-1">
                      Explanation / Notes {statusModal.detail === 'other_detail' ? <span className="text-red-500">*</span> : <span className="text-gray-400 font-normal">(optional)</span>}
                    </label>
                    <textarea 
                      rows={3}
                      required={statusModal.detail === 'other_detail'}
                      placeholder={statusModal.detail === 'other_detail' ? "Please explain the reason when selecting Other..." : "Enter operational notes or specific details for this action..."}
                      value={statusModal.notes}
                      onChange={(e) => setStatusModal({ ...statusModal, notes: e.target.value, error: '' })}
                      className="w-full border border-gray-200 rounded-xl p-2.5 text-xs text-gray-800 outline-none focus:border-[#b32d2d] resize-none"
                    />
                  </div>
                </>
              ) : (
                <div>
                  <p className="text-xs text-gray-600 mb-3">
                    Reactivating will restore dashboard access for <span className="font-bold text-gray-800">@{statusModal.admin.username}</span> and reset suspension flags.
                  </p>
                </div>
              )}

              <div className="flex items-center gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  disabled={statusModal.isSubmitting}
                  onClick={() => setStatusModal({ isOpen: false, admin: null, reason: initialReasonKey, detail: '', notes: '', error: '', isSubmitting: false })}
                  className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-all cursor-pointer"
                >
                  Cancel
                </button>
                
                <button
                  type="submit"
                  disabled={statusModal.isSubmitting}
                  className={`flex-1 py-2.5 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    (statusModal.admin.is_active ?? true)
                      ? 'bg-[#b32d2d] hover:bg-[#8b2323]'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {statusModal.isSubmitting && <Loader2 className="animate-spin" size={14} />}
                  {(statusModal.admin.is_active ?? true) ? 'Confirm Suspension' : 'Confirm Activation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </AdminLayout>
  );
}