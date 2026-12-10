import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  FileText, Search, Filter, MapPin, X, 
  Image as ImageIcon, Video, Loader2,
  Calendar, ArrowUpDown, User, Clock, CheckCircle2, RefreshCw, AlertTriangle, CalendarDays, Tag, Phone
} from 'lucide-react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

import AdminLayout from '../components/header';
import DateRangeFilter from '../components/DateRangeFilter';
import Pagination from '../components/Pagination';
import {
  buildUrl, parsePage, fetchAllPages, getDateRangeParams,
  DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, SERVER_FILTERS
} from '../utils/pagination';

const getApiBaseUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL.replace(/\/$/, "");
  }
  return `https://api.aksyon.online`;
};

const API_BASE_URL = getApiBaseUrl();

// CACHE KEYS
// v15: reports now carry `street`; the list is paginated ({ count, results }) and only page 1 at the default page size is cached
const CACHE_KEY_REPORTS = 'cache_admin_reports_v15';
const CACHE_KEY_UNITS = 'cache_admin_units_v2';
const MAX_ALL_REPORT_PAGES = 30; // up to 1,500 reports (respects 60 req/min throttle)

// Remove caches left behind by older versions of this page.
try {
  ['cache_admin_reports_v12', 'cache_admin_reports_v13', 'cache_admin_reports_v14', 'cache_admin_users_map_v10', 'cache_admin_users_map_v11', 'cache_admin_phones_map_v1']
    .forEach((key) => sessionStorage.removeItem(key));
} catch {
  /* ignore */
}

const redMarkerIcon = L.divIcon({
  className: 'custom-map-marker',
  html: `<div style="background-color: #ef4444; width: 18px; height: 18px; border-radius: 50%; border: 3px solid white; box-shadow: 0 0 10px rgba(0,0,0,0.3);"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9]
});

// Only used when a report has no usable coordinates (barangay names match the backend's Barangay choices)
const barangayCoordsFallback = {
  'Sta. Trinidad': [15.1320, 120.5950],
  'San Nicolas': [15.140, 120.5910],
  'Lourdes North West': [15.1410, 120.5810],
  'Claro M. Recto': [15.1420, 120.5990]
};
const DEFAULT_MAP_CENTER = [15.1320, 120.5950];

export const ANGELES_BARANGAYS = [
  "Sta. Trinidad",
  "San Nicolas",
  "Lourdes North West",
  "Claro M. Recto"
];

function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const CATEGORY_MAP = {
  'road_accident': 'Road Accident',
  'fire': 'Fire',
  'natural_hazard': 'Flooding and Natural Hazards',
  'flooding_and_natural_hazards': 'Flooding and Natural Hazards',
  'medical_emergency': 'Medical Emergency',
  'infrastructure_hazard': 'Infrastructure Hazard',
  'public_safety': 'Public Safety Incident',
  'other': 'Other'
};

// Which kinds of emergency unit can respond to each category.
// Must match EmergencyUnit.unit_type on the backend: hospital | police | fire
const CATEGORY_UNIT_TYPES = {
  'Road Accident': ['hospital', 'police'],
  'Fire': ['fire'],
  'Medical Emergency': ['hospital'],
  'Public Safety Incident': ['police'],
  // No dedicated unit type exists for these, so the nearest active unit of any type is used
  'Flooding and Natural Hazards': [],
  'Infrastructure Hazard': [],
  'Other': []
};

const UNIT_TYPE_LABELS = { hospital: 'Ambulance / Medical', police: 'Police', fire: 'Fire' };

const STATUS_API = { Pending: 'pending', Ongoing: 'ongoing', Resolved: 'resolved', Dismissed: 'dismissed' };

// Display name -> API value, used for the server-side category filter
const CATEGORY_API = {
  'Road Accident': 'road_accident',
  'Fire': 'fire',
  'Medical Emergency': 'medical_emergency',
  'Flooding and Natural Hazards': 'natural_hazard',
  'Infrastructure Hazard': 'infrastructure_hazard',
  'Public Safety Incident': 'public_safety',
  'Other': 'other'
};

const readCachedReports = () => {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY_REPORTS);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && Array.isArray(parsed.results) ? parsed : null;
  } catch {
    return null;
  }
};
const STATUS_OPTIONS = ['Pending', 'Ongoing', 'Resolved', 'Dismissed'];

const normalizeStatus = (value) => {
  const v = String(value || '').toLowerCase();
  if (!v || v === 'pending' || v === 'submitted') return 'Pending';
  if (v === 'ongoing') return 'Ongoing';
  if (v === 'dismissed') return 'Dismissed';
  return 'Resolved';
};

// Mirrors the backend's status rules: pending -> ongoing | dismissed, ongoing -> resolved | dismissed.
// Resolved and dismissed reports are final, so any other change would be rejected with a 400.
const STATUS_TRANSITIONS = {
  Pending: ['Ongoing', 'Dismissed'],
  Ongoing: ['Resolved', 'Dismissed'],
  Resolved: [],
  Dismissed: []
};
const canChangeStatus = (from, to) => from === to || (STATUS_TRANSITIONS[from] || []).includes(to);
const isFinalStatus = (status) => (STATUS_TRANSITIONS[status] || []).length === 0;

const STATUS_SELECT_CLASS = {
  Pending: 'bg-[#fffbeb] text-[#92400e] border-[#fde68a]',
  Ongoing: 'bg-blue-50 text-blue-700 border-blue-300',
  Resolved: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  Dismissed: 'bg-gray-100 text-gray-700 border-gray-300'
};

const STATUS_TEXT_CLASS = {
  Pending: 'text-amber-600',
  Ongoing: 'text-[#109EEF]',
  Resolved: 'text-emerald-600',
  Dismissed: 'text-gray-500'
};

// Native <option>s inherit the select's tinted colors, so they are forced to plain white/black.
const OPTION_STYLE = { backgroundColor: '#ffffff', color: '#111827' };

const capitalizeFirst = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const prettify = (value) => capitalizeFirst(String(value || '').replace(/_/g, ' '));

// Pure helper (no state), so it lives outside the component
const resolveUserDisplayName = (u) => {
  if (!u) return null;
  if (typeof u === 'string') return u.trim() || null;
  const firstLast = `${u.first_name || ''} ${u.last_name || ''}`.trim();
  if (firstLast) return firstLast;
  if (u.full_name && u.full_name.trim()) return u.full_name.trim();
  if (u.username && u.username.trim()) return u.username.trim();
  if (u.email && u.email.trim()) return u.email.split('@')[0];
  return null;
};

const DetailRow = ({ label, children, last = false, labelClass = 'text-gray-400' }) => (
  <div className={`flex justify-between gap-4 py-1.5 ${last ? '' : 'border-b border-gray-200/60'}`}>
    <span className={`font-bold uppercase ${labelClass}`}>{label}</span>
    <span className="font-bold text-gray-800 text-right">{children}</span>
  </div>
);

export default function ReportsPage() {
  const navigate = useNavigate();

  const [cachedFirstPage] = useState(readCachedReports);
  const [reports, setReports] = useState(cachedFirstPage?.results || []);
  const [totalCount, setTotalCount] = useState(cachedFirstPage?.count || 0);
  const [allReports, setAllReports] = useState(null); // loaded on demand when filters/search/sort are active
  const [isAllLoading, setIsAllLoading] = useState(false);
  const [isAllTruncated, setIsAllTruncated] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Emergency units are only needed to pick a responder of the right TYPE for a report (see getNearestResponderText)
  const [emergencyUnits, setEmergencyUnits] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY_UNITS)) || [];
    } catch {
      return [];
    }
  });
  const [isUnitsLoading, setIsUnitsLoading] = useState(false);

  const [isLoading, setIsLoading] = useState(() => reports.length === 0);
  const [isSyncing, setIsSyncing] = useState(false);
  
  // Search, Filters & Sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All'); 
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [dateRangeFilter, setDateRangeFilter] = useState('all_time'); 
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState('date_desc');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pageError, setPageError] = useState('');
  // Full report returned by GET /api/reports/admin/<id>/ when a report is opened.
  // It carries the resident (username, email, contact, barangay) and the signed media URLs.
  const [reportDetail, setReportDetail] = useState(null); // { reportId, data }
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [dismissalReasons, setDismissalReasons] = useState([]); // [{ value, label }]
  const [dismissModal, setDismissModal] = useState({ isOpen: false, reportId: null, reason: '', error: '' });

  const [selectedReport, setSelectedReport] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirm',
    action: null
  });

  const videoCache = useRef({});
  const [activeVideoUrl, setActiveVideoUrl] = useState(null);
  const [isVideoLoading, setIsVideoLoading] = useState(false);

  // Refs that keep the fetch functions stable and prevent request storms
  const hasReportsRef = useRef(reports.length > 0);
  const reportsRef = useRef(reports);
  const totalCountRef = useRef(totalCount);
  const requestIdRef = useRef(0);          // only the newest request may update the table
  const allRequestIdRef = useRef(0);
  const allInFlightRef = useRef(false);
  const lastQueryKeyRef = useRef('{}');
  const unitsFetchedRef = useRef(false);   // the units list is loaded once per visit, when the first report is opened
  const unitsRequestRef = useRef(null);
  const lastFetchRef = useRef(0);
  const modalReportIdRef = useRef(null);     // guards against a slow detail response for a report that was closed

  reportsRef.current = reports;
  totalCountRef.current = totalCount;

  const token = localStorage.getItem('ac_token');

  const getAuthHeaders = useCallback((useBearer = false) => {
    const rawToken = token || '';
    const cleanToken = rawToken.replace(/^(Token|Bearer)\s+/i, '').trim();
    if (!cleanToken) return { 'Content-Type': 'application/json' };
    const authPrefix = useBearer ? 'Bearer' : 'Token';
    return {
      'Content-Type': 'application/json',
      'Authorization': rawToken.startsWith('Bearer ') || rawToken.startsWith('Token ') 
        ? rawToken 
        : `${authPrefix} ${cleanToken}`
    };
  }, [token]);

  const getCategoryName = (report) => {
    if (!report) return 'General Emergency';
    
    let rawCategory = '';

    if (typeof report.category === 'object' && report.category !== null) {
      rawCategory = report.category.name || report.category.title || report.category.label || report.category.code || '';
    } else if (report.category_name) {
      rawCategory = report.category_name;
    } else if (report.category) {
      rawCategory = String(report.category);
    } else if (report.incident_type) {
      rawCategory = String(report.incident_type);
    }

    const cleanKey = rawCategory.toLowerCase().trim();
    if (CATEGORY_MAP[cleanKey]) {
      return CATEGORY_MAP[cleanKey];
    }

    return rawCategory || report.short_message || 'General Emergency';
  };

  // The list endpoint embeds user: { first_name, last_name }, so no extra request is needed.
  const getReporterName = (report) => {
    if (!report) return 'Anonymous Citizen';
    return resolveUserDisplayName(report.user) || 'Anonymous Citizen';
  };

  // Username, email, contact number and barangay come from the detail endpoint (see handleOpenReportModal).
  const getResident = (report) => {
    if (!report) return {};
    const detailUser =
      reportDetail && reportDetail.reportId === report.id ? reportDetail.data?.user : null;
    return {
      name: resolveUserDisplayName(detailUser) || getReporterName(report),
      username: detailUser?.username || '',
      email: detailUser?.email || '',
      contact: detailUser?.contact_number || '',
      barangay: detailUser?.residential_barangay || ''
    };
  };

  const getReasonLabel = (value) =>
    dismissalReasons.find(r => r.value === value)?.label || prettify(value);

  // The street the resident reported (Report.street). Falls back to the coordinates for older reports without one.
  const getStreetText = (report) => (report?.street ? String(report.street).trim() : '');

  const getExactAddressSubtitle = (report) => {
    if (!report) return 'Exact address not specified';

    const street = getStreetText(report);
    if (street) return street;

    const lat = parseFloat(report.latitude);
    const lng = parseFloat(report.longitude);
    if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
      return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    }

    return 'Exact address not specified';
  };

  // Loads the emergency units (every page, 50 per request). It runs once per visit and only when a report is
  // opened, so the Reports page does not request the units just to show the table.
  const ensureEmergencyUnits = useCallback(() => {
    if (unitsFetchedRef.current || unitsRequestRef.current) return;

    setIsUnitsLoading(true);
    unitsRequestRef.current = (async () => {
      try {
        const result = await fetchAllPages(`${API_BASE_URL}/api/emergency-units/`, {
          method: 'GET',
          headers: getAuthHeaders()
        });
        if (result.ok) {
          unitsFetchedRef.current = true;
          setEmergencyUnits(result.results);
          try {
            localStorage.setItem(CACHE_KEY_UNITS, JSON.stringify(result.results));
          } catch {
            /* storage unavailable - ignore */
          }
        }
      } catch (error) {
        console.error("Error fetching emergency units:", error);
      } finally {
        unitsRequestRef.current = null;
        setIsUnitsLoading(false);
      }
    })();
  }, [getAuthHeaders]);

  // Debounce the search box before it is sent to the server
  useEffect(() => {
    if (!SERVER_FILTERS) return undefined;
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Query parameters sent to the server. Empty while SERVER_FILTERS is off, so changing a filter
  // does not call the API (search and filters then only narrow the rows already loaded).
  //   search, status, category, created_from, created_to, ordering
  const serverQuery = useMemo(() => {
    if (!SERVER_FILTERS) return {};
    const query = {};
    if (debouncedSearch.trim()) query.search = debouncedSearch.trim();
    if (statusFilter !== 'All') query.status = STATUS_API[statusFilter];
    if (categoryFilter !== 'All') query.category = CATEGORY_API[categoryFilter];
    Object.assign(query, getDateRangeParams(dateRangeFilter, fromDate, toDate));
    query.ordering =
      sortBy === 'date_asc' ? 'created_at' : sortBy === 'resolved_desc' ? '-resolved_at' : '-created_at';
    return query;
  }, [debouncedSearch, statusFilter, categoryFilter, dateRangeFilter, fromDate, toDate, sortBy]);
  const serverQueryKey = JSON.stringify(serverQuery);

  // GET /api/reports/admin/?page=&page_size=   (server-side pagination: { count, results })
  const fetchReports = useCallback(async (silent = false) => {
    if (!token) return;

    // A changed server-side filter restarts from page 1. This call is skipped; the page change triggers the next one.
    if (lastQueryKeyRef.current !== serverQueryKey) {
      lastQueryKeyRef.current = serverQueryKey;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }

    const requestId = ++requestIdRef.current;
    if (!silent && !hasReportsRef.current) setIsLoading(true);
    setIsSyncing(true);

    try {
      const url = buildUrl(`${API_BASE_URL}/api/reports/admin/`, {
        ...JSON.parse(serverQueryKey),
        page,
        page_size: pageSize
      });
      const response = await fetch(url, { method: 'GET', headers: getAuthHeaders() });
      if (requestId !== requestIdRef.current) return;

      if (response.ok) {
        const parsed = parsePage(await response.json());
        if (requestId !== requestIdRef.current) return;

        hasReportsRef.current = true;
        setReports(parsed.results);
        setTotalCount(parsed.count);
        if (page === 1 && pageSize === DEFAULT_PAGE_SIZE && serverQueryKey === '{}') {
          try {
            sessionStorage.setItem(CACHE_KEY_REPORTS, JSON.stringify({ count: parsed.count, results: parsed.results }));
          } catch {
            /* storage unavailable - ignore */
          }
        }
        setPageError(prev => (prev.startsWith('Could not load reports') ? '' : prev));
      } else if (response.status === 404 && page > 1) {
        // That page no longer exists (e.g. the last row of the last page was removed): go back one page
        setPage(p => Math.max(1, p - 1));
        return;
      } else {
        setPageError(`Could not load reports (HTTP ${response.status}).`);
      }
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      console.error("Error fetching reports:", error);
      setPageError('Could not load reports. Check your connection and try again.');
    } finally {
      if (requestId === requestIdRef.current) {
        lastFetchRef.current = Date.now();
        setIsLoading(false);
        setIsSyncing(false);
      }
    }
  }, [token, getAuthHeaders, page, pageSize, serverQueryKey]);

  const filtersActive = Boolean(
    searchQuery.trim() || statusFilter !== 'All' || categoryFilter !== 'All' ||
    dateRangeFilter !== 'all_time' || fromDate || toDate || sortBy !== 'date_desc'
  );

  // Loads all pages (50 rows/request) only when filters, search, or non-default sorting are active.
  const fetchAllReports = useCallback(async (force = false) => {
    if (!token) return;
    if (!force && allInFlightRef.current) return;

    // If all reports already fit on the single loaded page, reuse them with 0 extra requests.
    if (!force && totalCountRef.current > 0 && reportsRef.current.length >= totalCountRef.current) {
      setAllReports(reportsRef.current);
      setIsAllTruncated(false);
      return;
    }

    allInFlightRef.current = true;
    const reqId = ++allRequestIdRef.current;
    setIsAllLoading(true);
    setIsSyncing(true);

    try {
      const result = await fetchAllPages(
        `${API_BASE_URL}/api/reports/admin/`,
        { method: 'GET', headers: getAuthHeaders() },
        { pageSize: MAX_PAGE_SIZE, maxPages: MAX_ALL_REPORT_PAGES }
      );
      if (reqId !== allRequestIdRef.current) return;

      if (result.ok) {
        setAllReports(result.results);
        setIsAllTruncated(result.truncated);
        setPageError(prev =>
          prev.startsWith('Could not load') || prev.startsWith('Too many requests') ? '' : prev
        );
      } else if (result.status === 429) {
        setPageError('Too many requests right now. Please wait a moment and click Refresh.');
      } else {
        setPageError(`Could not load all reports for filtering (HTTP ${result.status}).`);
      }
    } catch (error) {
      if (reqId !== allRequestIdRef.current) return;
      console.error("Error fetching all reports:", error);
      setPageError('Could not load all reports. Check your connection and try again.');
    } finally {
      if (reqId === allRequestIdRef.current) {
        allInFlightRef.current = false;
        setIsAllLoading(false);
        setIsSyncing(false);
      }
    }
  }, [token, getAuthHeaders]);

  // Unfiltered mode: load the single current page and refresh on tab focus (at most once every 30s).
  useEffect(() => {
    if (!token) {
      navigate('/login');
      return undefined;
    }
    if (filtersActive) return undefined;

    fetchReports(hasReportsRef.current);

    const handleFocus = () => {
      if (Date.now() - lastFetchRef.current < 30000) return;
      fetchReports(true);
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [token, navigate, filtersActive, fetchReports]);

  // Filtered mode: load all pages once on demand so filtering/search/sorting spans every page.
  useEffect(() => {
    if (!token || !filtersActive) return;
    if (allReports === null) {
      fetchAllReports(false);
    }
  }, [token, filtersActive, allReports, fetchAllReports]);

  // ISOLATED REFRESH BUTTON HANDLER
  const handleLocalSync = (e) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      sessionStorage.removeItem(CACHE_KEY_REPORTS);
    } catch {
      /* ignore */
    }
    setIsAllTruncated(false);
    if (filtersActive) {
      fetchAllReports(true);
    } else {
      setAllReports(null);
      fetchReports(false);
    }
  };

  // Nearest ACTIVE emergency unit of a type that can respond to the report's category
  // (e.g. police or hospital for a road accident, a fire station for a fire).
  // The reports list also carries nearest_responder, but the backend picks the closest unit of ANY type
  // (it can return a fire substation for a medical emergency), so it is only used for categories
  // that have no unit-type requirement.
  const getNearestResponderText = (report) => {
    if (!report) return 'N/A';

    const allowedTypes = CATEGORY_UNIT_TYPES[getCategoryName(report)] || [];
    const describe = (unit, km) => {
      const typeLabel = UNIT_TYPE_LABELS[String(unit.unit_type || '').toLowerCase()];
      const distance = Number.isFinite(km) ? ` (${km.toFixed(2)} km)` : '';
      return `${unit.name || 'Emergency Unit'}${typeLabel ? ` · ${typeLabel}` : ''}${distance}`;
    };

    // Any unit type may respond: the backend's answer is correct
    if (allowedTypes.length === 0 && report.nearest_responder) {
      const km = report.distance_km != null && report.distance_km !== '' ? Number(report.distance_km) : NaN;
      return describe(report.nearest_responder, km);
    }

    let reportLat = parseFloat(report.latitude);
    let reportLng = parseFloat(report.longitude);

    if (isNaN(reportLat) || isNaN(reportLng) || reportLat === 0 || reportLng === 0) {
      const fallback = barangayCoordsFallback[report.barangay || report.location] || DEFAULT_MAP_CENTER;
      reportLat = fallback[0];
      reportLng = fallback[1];
    }

    const pool = emergencyUnits.filter(u => {
      const uLat = parseFloat(u.latitude);
      const uLng = parseFloat(u.longitude);
      return u.is_active !== false && !isNaN(uLat) && !isNaN(uLng) && uLat !== 0 && uLng !== 0;
    });

    if (pool.length === 0) return isUnitsLoading ? 'Loading...' : 'N/A';

    let candidates = pool;
    if (allowedTypes.length > 0) {
      candidates = pool.filter(u =>
        allowedTypes.includes(String(u.unit_type || u.type || '').toLowerCase())
      );
      // Don't silently fall back to the wrong kind of unit
      if (candidates.length === 0) return 'No matching responder available';
    }

    let nearestUnit = null;
    let minDistance = Infinity;

    candidates.forEach(unit => {
      const dist = calculateHaversineDistance(
        reportLat,
        reportLng,
        parseFloat(unit.latitude),
        parseFloat(unit.longitude)
      );
      if (dist < minDistance) {
        minDistance = dist;
        nearestUnit = unit;
      }
    });

    return describe(nearestUnit, minDistance);
  };

  // GET /api/reports/admin/<id>/ returns the resident and fresh signed media URLs. The list endpoint
  // no longer includes either, so this is fetched each time a report is opened (signed URLs expire).
  const handleOpenReportModal = async (report) => {
    modalReportIdRef.current = report.id;
    ensureEmergencyUnits();
    setSelectedReport(report);
    setActiveVideoUrl(null);
    setIsVideoLoading(false);
    setReportDetail(null);
    setDetailError('');
    setIsDetailLoading(true);
    setIsModalOpen(true);

    let detail = null;
    let loadError = '';
    try {
      const res = await fetch(`${API_BASE_URL}/api/reports/admin/${report.id}/`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        detail = await res.json();
      } else {
        loadError = `Could not load full report details (HTTP ${res.status}).`;
      }
    } catch (err) {
      console.error("Failed to fetch report details:", err);
      loadError = 'Could not load full report details.';
    }

    // The modal was closed or another report was opened while this request was running
    if (modalReportIdRef.current !== report.id) return;

    setReportDetail(detail ? { reportId: report.id, data: detail } : null);
    setDetailError(loadError);
    setIsDetailLoading(false);

    if (detail?.video_thumbnail_url) {
      if (videoCache.current[report.id]) {
        setActiveVideoUrl(videoCache.current[report.id]);
        return;
      }

      setIsVideoLoading(true);
      try {
        const res = await fetch(`${API_BASE_URL}/api/reports/admin/${report.id}/video-url/`, {
          headers: getAuthHeaders()
        });

        if (res.ok) {
          const data = await res.json();
          if (data.video_url && modalReportIdRef.current === report.id) {
            videoCache.current[report.id] = data.video_url;
            setActiveVideoUrl(data.video_url);
          }
        }
      } catch (err) {
        console.error("Failed to fetch signed video URL:", err);
      } finally {
        if (modalReportIdRef.current === report.id) {
          setIsVideoLoading(false);
        }
      }
    }
  };

  const closeReportModal = () => {
    modalReportIdRef.current = null;
    setIsVideoLoading(false);
    setDetailError('');
    setIsModalOpen(false);
  };

  const executeStatusUpdate = async (reportId, newStatus, dismissalReason = null) => {
    const value = STATUS_API[newStatus] || String(newStatus).toLowerCase();
    const now = new Date().toISOString();
    const original = (allReports || reports).find(r => r.id === reportId) || reports.find(r => r.id === reportId) || null;
    const current = original || {};

    // Optimistic values (the server sets the real timestamps; a silent refetch follows)
    const local = { status: value };
    if (value === 'ongoing' && !current.ongoing_at) local.ongoing_at = now;
    if (value === 'resolved' && !current.resolved_at) local.resolved_at = now;
    if (value === 'dismissed') {
      local.dismissed_at = current.dismissed_at || now;
      local.dismissal_reason = dismissalReason;
    } else {
      local.dismissed_at = null;
      local.dismissal_reason = null;
    }

    const patchList = (list) => list.map(r => (r.id === reportId ? { ...r, ...local } : r));
    setReports(patchList);
    setAllReports(prev => (prev ? patchList(prev) : prev));
    if (selectedReport && selectedReport.id === reportId) {
      setSelectedReport(prev => ({ ...prev, ...local }));
    }

    const revert = (message) => {
      if (original) {
        const restoreList = (list) => list.map(r => (r.id === reportId ? original : r));
        setReports(restoreList);
        setAllReports(prev => (prev ? restoreList(prev) : prev));
        setSelectedReport(prev => (prev && prev.id === reportId ? original : prev));
      }
      setPageError(message);
    };

    const body = { status: value };
    if (value === 'dismissed') body.dismissal_reason = dismissalReason;

    try {
      const res = await fetch(`${API_BASE_URL}/api/reports/admin/${reportId}/`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const detail = err.detail || (Array.isArray(err.dismissal_reason) ? err.dismissal_reason[0] : '') || (Array.isArray(err.status) ? err.status[0] : '');
        revert(detail || `Could not update Report #${reportId} (HTTP ${res.status}).`);
        return;
      }

      setPageError('');
      try {
        sessionStorage.removeItem(CACHE_KEY_REPORTS);
      } catch {
        /* ignore */
      }
      if (!filtersActive) {
        setAllReports(null);
        fetchReports(true);
      }
    } catch (error) {
      console.error("Failed to execute status update:", error);
      revert('Could not reach the server. The status was not changed.');
    }
  };

  const loadDismissalReasons = async (reportId) => {
    if (dismissalReasons.length > 0) return;
    try {
      // DRF's OPTIONS response lists the valid dismissal_reason choices for this endpoint
      const res = await fetch(`${API_BASE_URL}/api/reports/admin/${reportId}/`, {
        method: 'OPTIONS',
        headers: getAuthHeaders()
      });
      if (!res.ok) return;
      const meta = await res.json();
      const field = meta?.actions?.PUT?.dismissal_reason || meta?.actions?.PATCH?.dismissal_reason;
      const choices = (field?.choices || [])
        .filter(c => c.value)
        .map(c => ({ value: c.value, label: c.display_name || prettify(c.value) }));
      setDismissalReasons(choices);
    } catch (err) {
      console.error("Failed to load dismissal reasons:", err);
    }
  };

  const openDismissModal = (reportId) => {
    setDismissModal({ isOpen: true, reportId, reason: '', error: '' });
    loadDismissalReasons(reportId);
  };

  const submitDismissal = () => {
    if (!dismissModal.reason) {
      setDismissModal(prev => ({ ...prev, error: 'Please select a dismissal reason.' }));
      return;
    }
    const { reportId, reason } = dismissModal;
    setDismissModal({ isOpen: false, reportId: null, reason: '', error: '' });
    executeStatusUpdate(reportId, 'Dismissed', reason);
  };

  const requestStatusUpdate = (reportId, newStatus) => {
    if (newStatus === 'Dismissed') {
      openDismissModal(reportId);
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Update Report Status',
      message: `Are you sure you want to change the status of Report #${reportId} to "${newStatus}"?`,
      confirmText: 'Update Status',
      action: () => executeStatusUpdate(reportId, newStatus)
    });
  };

  if (!token) {
    return <div className="min-h-screen bg-[#1a1a1a] flex items-center justify-center text-gray-400 font-bold">Redirecting...</div>;
  }

  const formatDate = (dateString) => {
    if (!dateString) return 'Recent';
    const d = new Date(dateString);
    return isNaN(d.getTime()) 
      ? dateString 
      : d.toLocaleDateString('en-US', { 
          month: 'short', 
          day: '2-digit', 
          year: 'numeric', 
          hour: '2-digit', 
          minute: '2-digit',
          second: '2-digit',
          hour12: true
        });
  };

  const formatResolvedTime = (report) => {
    const isResolved = String(report?.status).toLowerCase() === 'resolved';
    if (!isResolved) return '—';
    if (report.resolved_at) {
      const d = new Date(report.resolved_at);
      return isNaN(d.getTime()) ? report.resolved_at : d.toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    }
    return '—';
  };

  const formatTimestamp = (value) => {
    if (!value) return '—';
    const d = new Date(value);
    return isNaN(d.getTime())
      ? String(value)
      : d.toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  };

  const formatDismissedTime = (report) =>
    normalizeStatus(report?.status) === 'Dismissed' ? formatTimestamp(report.dismissed_at) : '—';

  // Enhanced Filter Logic (filters across all loaded pages when filtersActive is true)
  const sourceReports = filtersActive ? (allReports || []) : reports;
  const filteredReports = sourceReports.filter(report => {
    if (!report) return false;
    const reportText = (report.short_message || report.description || '').toLowerCase();
    const resolvedCatName = getCategoryName(report);
    const categoryText = resolvedCatName.toLowerCase();
    const barangayText = (report.barangay || report.location || '').toLowerCase();
    const streetText = getStreetText(report).toLowerCase();
    const posterText = getReporterName(report).toLowerCase();
    const query = searchQuery.trim().toLowerCase();

    const matchedSearch = reportText.includes(query) || categoryText.includes(query) || barangayText.includes(query) || streetText.includes(query) || posterText.includes(query) || String(report.id).includes(query);
    const currentStat = String(report.status).toLowerCase();
    
    let matchedStatus = true;
    if (statusFilter === 'Pending') matchedStatus = (currentStat === 'pending' || currentStat === 'submitted');
    else if (statusFilter === 'Ongoing') matchedStatus = (currentStat === 'ongoing');
    else if (statusFilter === 'Resolved') matchedStatus = (currentStat === 'resolved');
    else if (statusFilter === 'Dismissed') matchedStatus = (currentStat === 'dismissed');

    // Category Filter Match
    let matchedCategory = true;
    if (categoryFilter !== 'All') {
      matchedCategory = resolvedCatName.toLowerCase() === categoryFilter.toLowerCase();
    }

    let matchedDate = true;
    const now = new Date();

    // Custom From/To Date Range (local-time day boundaries)
    if ((fromDate || toDate) && (report.created_at || report.timestamp)) {
      const reportDateRaw = report.created_at || report.timestamp;
      const reportTime = new Date(reportDateRaw).getTime();
      const startMs = fromDate ? new Date(`${fromDate}T00:00:00.000`).getTime() : 0;
      const endMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : Infinity;
      if (!isNaN(reportTime)) {
        matchedDate = reportTime >= startMs && reportTime <= endMs;
      }
    } 
    // Preset Date Filter
    else if (dateRangeFilter !== 'all_time' && dateRangeFilter !== 'custom' && (report.created_at || report.timestamp)) {
      const reportDateRaw = report.created_at || report.timestamp;
      const reportTimestamp = new Date(reportDateRaw).getTime();
      if (!isNaN(reportTimestamp)) {
        if (dateRangeFilter === 'today') {
          // Compare LOCAL calendar days (toISOString() is UTC and is off by 8h in the Philippines)
          const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
          const startOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
          matchedDate = reportTimestamp >= startOfToday && reportTimestamp < startOfTomorrow;
        } else if (dateRangeFilter === '7_days') {
          const sevenDaysAgo = now.getTime() - (7 * 24 * 60 * 60 * 1000);
          matchedDate = reportTimestamp >= sevenDaysAgo;
        } else if (dateRangeFilter === '30_days') {
          const thirtyDaysAgo = now.getTime() - (30 * 24 * 60 * 60 * 1000);
          matchedDate = reportTimestamp >= thirtyDaysAgo;
        }
      }
    }

    return matchedSearch && matchedStatus && matchedCategory && matchedDate;
  }).sort((a, b) => {
    const timeA = new Date(a.created_at || a.timestamp || 0).getTime();
    const timeB = new Date(b.created_at || b.timestamp || 0).getTime();
    if (sortBy === 'date_desc') return timeB - timeA;
    if (sortBy === 'date_asc') return timeA - timeB;
    if (sortBy === 'resolved_desc') return new Date(b.resolved_at || 0).getTime() - new Date(a.resolved_at || 0).getTime();
    return 0;
  });

  const filteredTotalPages = Math.max(1, Math.ceil(filteredReports.length / pageSize));
  const activePage = filtersActive ? Math.min(page, filteredTotalPages) : page;
  const visibleReports = filtersActive
    ? filteredReports.slice((activePage - 1) * pageSize, activePage * pageSize)
    : filteredReports;
  const pagerCount = filtersActive ? filteredReports.length : totalCount;
  const isTableLoading = isLoading || (filtersActive && allReports === null && isAllLoading);
  const pagerNote =
    filtersActive && isAllTruncated
      ? `Showing matches from the first ${MAX_ALL_REPORT_PAGES * MAX_PAGE_SIZE} reports.`
      : '';

  let modalLat = parseFloat(selectedReport?.latitude);
  let modalLng = parseFloat(selectedReport?.longitude);
  const selectedBrgy = selectedReport?.barangay || selectedReport?.location || 'Not specified';

  if (isNaN(modalLat) || isNaN(modalLng) || modalLat === 0 || modalLng === 0) {
    const fallback = barangayCoordsFallback[selectedBrgy] || DEFAULT_MAP_CENTER;
    modalLat = fallback[0];
    modalLng = fallback[1];
  }

  const detailData =
    reportDetail && selectedReport && reportDetail.reportId === selectedReport.id ? reportDetail.data : null;
  const imageUrl = detailData?.image_url || null;
  const videoThumbUrl = detailData?.video_thumbnail_url || null;
  const hasImage = Boolean(imageUrl);
  const hasVideo = Boolean(videoThumbUrl || activeVideoUrl);

  const cartoUrl = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 lg:p-8 h-full overflow-y-auto bg-[#f0f0f0] flex flex-col">
        
        {/* PAGE HEADER */}
        <div className="flex items-center gap-3 mb-5 shrink-0">
          <FileText className="text-[#b32d2d]" size={24} />
          <h1 className="font-black text-xl sm:text-2xl text-gray-900">Incident Reports</h1>
        </div>

        {pageError && (
          <div className="mb-4 p-3 rounded-lg text-xs font-semibold flex items-center gap-2 border bg-red-50 text-red-700 border-red-200 shrink-0">
            <AlertTriangle size={16} className="shrink-0" />
            <span className="flex-1">{pageError}</span>
            <X size={16} className="cursor-pointer shrink-0" onClick={() => setPageError('')} />
          </div>
        )}

        {/* CONTROLS HEADER */}
        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-between gap-3 mb-6 shrink-0">
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full">
            
            {/* SEARCH */}
            <div className="relative bg-white border border-gray-300 rounded-lg flex items-center shadow-xs w-full sm:w-64 lg:w-72 overflow-hidden">
              <Search size={18} className="text-gray-400 ml-3 shrink-0" />
              <input 
                type="text" 
                placeholder="Search by category, resident, street, description..." 
                value={searchQuery} 
                onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }} 
                className="w-full py-2 px-3 text-xs font-medium text-gray-700 focus:outline-none" 
              />
            </div>

            {/* CATEGORY FILTER DROPDOWN */}
            <div className="bg-white border border-gray-300 rounded-lg flex items-center px-3 shadow-xs text-xs text-gray-600 font-bold">
              <Tag size={14} className="text-gray-400 mr-2 shrink-0" />
              <select value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }} className="py-2 bg-transparent focus:outline-none cursor-pointer pr-2 w-full">
                <option value="All">All Categories</option>
                <option value="Road Accident">Road Accident</option>
                <option value="Fire">Fire</option>
                <option value="Medical Emergency">Medical Emergency</option>
                <option value="Flooding and Natural Hazards">Flooding & Natural Hazards</option>
                <option value="Infrastructure Hazard">Infrastructure Hazard</option>
                <option value="Public Safety Incident">Public Safety Incident</option>
                <option value="Other">Other</option>
              </select>
            </div>

            {/* STATUS FILTER */}
            <div className="bg-white border border-gray-300 rounded-lg flex items-center px-3 shadow-xs text-xs text-gray-600 font-bold">
              <Filter size={14} className="text-gray-400 mr-2 shrink-0" />
              <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="py-2 bg-transparent focus:outline-none cursor-pointer pr-2 w-full">
                <option value="All">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Ongoing">Ongoing</option>
                <option value="Resolved">Resolved</option>
                <option value="Dismissed">Dismissed</option>
              </select>
            </div>

            {/* DATE FILTER (the From/To calendar opens from "Custom Date Range...") */}
            <DateRangeFilter
              preset={dateRangeFilter}
              from={fromDate}
              to={toDate}
              presets={[
                { value: 'all_time', label: 'All Time' },
                { value: '7_days', label: 'This Week (7 Days)' },
                { value: 'today', label: 'Today' },
                { value: '30_days', label: 'Last 30 Days' }
              ]}
              onChange={({ preset, from, to }) => {
                setDateRangeFilter(preset);
                setFromDate(from || '');
                setToDate(to || '');
                setPage(1);
              }}
            />

            {/* SORT DROPDOWN */}
            <div className="bg-white border border-gray-300 rounded-lg flex items-center px-3 shadow-xs text-xs text-gray-600 font-bold">
              <ArrowUpDown size={14} className="text-gray-400 mr-2 shrink-0" />
              <select value={sortBy} onChange={(e) => { setSortBy(e.target.value); setPage(1); }} className="py-2 bg-transparent focus:outline-none cursor-pointer pr-2 w-full">
                <option value="date_desc">Newest First</option>
                <option value="date_asc">Oldest First</option>
                <option value="resolved_desc">Recently Resolved</option>
              </select>
            </div>

            {/* SYNC DATA BUTTON */}
            <button
              type="button"
              onClick={handleLocalSync}
              disabled={isSyncing}
              className="sm:ml-auto bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 px-3.5 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={isSyncing ? "animate-spin text-[#b32d2d]" : ""} /> 
              {isSyncing ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>

        {/* MASTER TABLE CONTAINER */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden flex-1 flex flex-col min-h-0">
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[1150px]">
              <thead>
                <tr className="border-b border-gray-200 bg-[#f8fafc] text-gray-800 text-[11px] font-black uppercase tracking-wider select-none">
                  <th className="py-3.5 px-4 sm:px-5 w-20">ID</th>
                  <th className="py-3.5 px-4 sm:px-5 w-48 sm:w-52">CREATED AT</th>
                  <th className="py-3.5 px-4 sm:px-5">INCIDENT CATEGORY</th>
                  <th className="py-3.5 px-4 sm:px-5 whitespace-nowrap">POSTER NAME</th>
                  <th className="py-3.5 px-4 sm:px-5 whitespace-nowrap">LOCATION (BARANGAY)</th>
                  <th className="py-3.5 px-4 sm:px-5 text-center whitespace-nowrap">ONGOING AT</th>
                  <th className="py-3.5 px-4 sm:px-5 text-center whitespace-nowrap">RESOLVED AT</th>
                  <th className="py-3.5 px-4 sm:px-5 text-center whitespace-nowrap">DISMISSED AT</th>
                  <th className="py-3.5 px-4 sm:px-5 text-center whitespace-nowrap">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {isTableLoading ? (
                  <tr><td colSpan="9" className="py-12 text-center text-gray-400 font-bold">{filtersActive ? 'Loading all reports for filtering...' : 'Querying reports database...'}</td></tr>
                ) : filtersActive && allReports === null ? (
                  <tr><td colSpan="9" className="py-12 text-center text-gray-400 font-medium">Could not load all reports. Click Refresh to try again.</td></tr>
                ) : visibleReports.length === 0 ? (
                  <tr><td colSpan="9" className="py-12 text-center text-gray-400 font-medium">No records matched your filter criteria.</td></tr>
                ) : (
                  visibleReports.map((report) => {
                    const displayLabel = normalizeStatus(report.status);

                    return (
                      <tr
                        key={report.id}
                        onClick={() => handleOpenReportModal(report)}
                        className="hover:bg-gray-50/80 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-4 sm:px-5 font-black text-gray-400 text-xs">#{report.id}</td>

                        <td className="py-3.5 px-4 sm:px-5 text-xs font-bold text-gray-800 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Clock size={13} className="text-red-500 shrink-0" />
                            <span>{formatDate(report.created_at || report.timestamp)}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 sm:px-5">
                          <div className="font-bold text-gray-900 text-xs">
                            {getCategoryName(report)}
                          </div>
                          <div
                            className="text-[11px] text-gray-400 font-medium mt-0.5 truncate max-w-[220px]"
                            title={getExactAddressSubtitle(report)}
                          >
                            {getExactAddressSubtitle(report)}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 sm:px-5 font-bold text-gray-800 text-xs whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <User size={13} className="text-gray-400 shrink-0" />
                            <span>{getReporterName(report)}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 sm:px-5 text-xs font-bold text-gray-800 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <MapPin size={13} className="text-red-500 shrink-0" />
                            <span>Brgy. {report.barangay || report.location || 'Not specified'}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 sm:px-5 text-center font-bold text-gray-800 text-[11px] whitespace-nowrap">
                          {formatTimestamp(report.ongoing_at)}
                        </td>

                        <td className="py-3.5 px-4 sm:px-5 text-center font-bold text-gray-800 text-[11px] whitespace-nowrap">
                          {formatResolvedTime(report)}
                        </td>

                        <td className="py-3.5 px-4 sm:px-5 text-center font-bold text-gray-800 text-[11px] whitespace-nowrap">
                          {formatDismissedTime(report)}
                        </td>

                        <td className="py-3.5 px-4 sm:px-5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <select
                            value={displayLabel}
                            disabled={isFinalStatus(displayLabel)}
                            title={isFinalStatus(displayLabel) ? `${displayLabel} reports can no longer change status` : undefined}
                            onChange={(e) => requestStatusUpdate(report.id, e.target.value)}
                            className={`px-2.5 sm:px-3 py-1 rounded-lg text-xs font-black uppercase tracking-wide border cursor-pointer outline-none transition-all disabled:cursor-not-allowed ${STATUS_SELECT_CLASS[displayLabel]}`}
                          >
                            {STATUS_OPTIONS.map(opt => (
                              <option key={opt} value={opt} disabled={!canChangeStatus(displayLabel, opt)} style={OPTION_STYLE} className="bg-white text-gray-900">{opt.toUpperCase()}</option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={activePage}
            pageSize={pageSize}
            count={pagerCount}
            note={pagerNote}
            disabled={isTableLoading}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          />
        </div>
      </div>

      {/* INSPECTION MODAL */}
      {isModalOpen && selectedReport && (() => {
        const statusLabel = normalizeStatus(selectedReport.status);
        const resident = getResident(selectedReport);
        const residentValue = (value) => (isDetailLoading ? 'Loading...' : (value || '—'));
        const modalStreet = getStreetText(detailData || selectedReport);
        return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3 sm:p-4 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden border border-gray-100 flex flex-col max-h-[90vh] my-auto">

            <div className="p-4 sm:p-6 border-b border-gray-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-gray-50/50 shrink-0">
              <div>
                <h3 className="font-black text-lg sm:text-xl text-gray-900 tracking-tight flex items-center gap-2">
                  Report ID #{selectedReport.id}
                </h3>
                <p className="text-xs text-gray-400 font-semibold mt-0.5 flex flex-wrap items-center gap-2">
                  <span>{formatDate(selectedReport.created_at || selectedReport.timestamp)}</span>
                  <span>•</span>
                  <span className={`uppercase font-black ${STATUS_TEXT_CLASS[statusLabel]}`}>{statusLabel}</span>
                </p>
              </div>

              <div className="flex items-center gap-2 sm:gap-3 w-full sm:w-auto justify-end">
                <select
                  value={statusLabel}
                  disabled={isFinalStatus(statusLabel)}
                  onChange={(e) => requestStatusUpdate(selectedReport.id, e.target.value)}
                  className="px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase border bg-white text-gray-900 outline-none cursor-pointer focus:border-[#b32d2d] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {STATUS_OPTIONS.map(opt => (
                    <option key={opt} value={opt} disabled={!canChangeStatus(statusLabel, opt)} style={OPTION_STYLE}>{opt.toUpperCase()}</option>
                  ))}
                </select>

                <button
                  onClick={closeReportModal}
                  className="bg-gray-200 hover:bg-gray-300 text-gray-700 text-xs font-bold px-4 py-2 rounded-lg transition-all active:scale-95 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1">

              <div>
                <h4 className="font-black text-sm text-gray-900 mb-2">Media Attachments</h4>
                
                {isDetailLoading ? (
                  <div className="p-10 bg-gray-50 rounded-xl border border-gray-200 flex flex-col items-center justify-center text-[#b32d2d] font-semibold gap-2">
                    <Loader2 className="animate-spin" size={26} />
                    <span className="text-xs">Loading report media...</span>
                  </div>
                ) : hasImage ? (
                  <div className="rounded-xl overflow-hidden border border-gray-200 max-h-80 bg-black flex items-center justify-center">
                    <img 
                      src={imageUrl} 
                      alt="Incident Evidence" 
                      className="max-h-80 object-contain w-full" 
                    />
                  </div>
                ) : hasVideo ? (
                  <div className="rounded-xl overflow-hidden border border-gray-200 max-h-80 bg-black flex flex-col items-center justify-center relative">
                    {isVideoLoading ? (
                      <div className="p-12 flex flex-col items-center justify-center text-[#b32d2d] font-semibold gap-2">
                        <Loader2 className="animate-spin text-[#b32d2d]" size={28} />
                        <span className="text-xs">Loading secure video stream...</span>
                      </div>
                    ) : activeVideoUrl ? (
                      <video 
                        src={activeVideoUrl} 
                        controls 
                        autoPlay
                        className="max-h-80 w-full object-contain"
                        preload="metadata"
                      >
                        Your browser does not support video playback.
                      </video>
                    ) : (
                      <div className="relative w-full h-80 flex items-center justify-center">
                        <img 
                          src={videoThumbUrl} 
                          alt="Video Thumbnail" 
                          className="max-h-80 w-full object-contain filter brightness-75" 
                        />
                        <div className="absolute flex flex-col items-center justify-center bg-black/60 px-4 py-2 rounded-lg text-white text-xs font-bold gap-1">
                          <Video size={20} className="text-red-500" />
                          <span>Video Processing / Preview</span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-6 bg-gray-50 rounded-xl border border-dashed border-gray-200 flex flex-col items-center justify-center text-gray-400">
                    <ImageIcon size={28} className="mb-2 text-gray-300" />
                    <span className="text-xs font-semibold">No image or video attached with this incident log.</span>
                  </div>
                )}
              </div>

              <div className="border-t border-gray-100 pt-4">
                <h4 className="font-black text-sm text-gray-900 mb-2">Incident Description</h4>
                <div className="p-4 bg-gray-50 rounded-xl border border-gray-100 text-xs text-gray-700 leading-relaxed font-medium">
                  {capitalizeFirst(selectedReport.description || selectedReport.short_message || '') || 'No additional description provided.'}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 border-t border-gray-100 pt-4">

                <div className="col-span-1 md:col-span-6 space-y-5">
                  <div className="space-y-3">
                    <div>
                      <h4 className="font-black text-sm text-gray-900">Report Details</h4>
                      <p className="text-xs text-gray-400">Core information submitted with this report.</p>
                    </div>

                    <div className="bg-gray-50 rounded-xl p-4 border border-gray-100 text-xs">
                      <DetailRow label="Category">{getCategoryName(selectedReport)}</DetailRow>
                      <DetailRow label="Location Area">Brgy. {selectedReport.barangay || selectedReport.location || 'Angeles City'}</DetailRow>
                      <DetailRow label="Street">{modalStreet || '—'}</DetailRow>
                      <DetailRow label="Coordinates">{modalLat.toFixed(6)}, {modalLng.toFixed(6)}</DetailRow>
                      <DetailRow label="Status">
                        <span className={`font-black uppercase ${STATUS_TEXT_CLASS[statusLabel]}`}>{statusLabel}</span>
                      </DetailRow>
                      <DetailRow label="Ongoing At">{formatTimestamp(selectedReport.ongoing_at)}</DetailRow>
                      {statusLabel === 'Resolved' && (
                        <DetailRow label="Resolved At" labelClass="text-emerald-600">
                          <span className="text-emerald-700">{formatResolvedTime(selectedReport)}</span>
                        </DetailRow>
                      )}
                      {statusLabel === 'Dismissed' && (
                        <>
                          <DetailRow label="Dismissed At">{formatTimestamp(selectedReport.dismissed_at)}</DetailRow>
                          <DetailRow label="Dismissal Reason">
                            {selectedReport.dismissal_reason ? getReasonLabel(selectedReport.dismissal_reason) : '—'}
                          </DetailRow>
                        </>
                      )}
                      <DetailRow label="Nearest Responder" last>{getNearestResponderText(selectedReport)}</DetailRow>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <h4 className="font-black text-sm text-gray-900">Resident Details</h4>
                      <p className="text-xs text-gray-400">The resident who submitted this report.</p>
                    </div>

                    {detailError && (
                      <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] font-semibold">
                        {detailError}
                      </div>
                    )}

                    <div className="bg-gray-50 rounded-xl p-4 border border-gray-100 text-xs">
                      <DetailRow label="Name">{resident.name}</DetailRow>
                      <DetailRow label="Username">{residentValue(resident.username)}</DetailRow>
                      <DetailRow label="Email">{residentValue(resident.email)}</DetailRow>
                      <DetailRow label="Contact Number">{residentValue(resident.contact)}</DetailRow>
                      <DetailRow label="Barangay" last>{residentValue(resident.barangay ? `Brgy. ${resident.barangay}` : '')}</DetailRow>
                    </div>
                  </div>
                </div>

                <div className="col-span-1 md:col-span-6 flex flex-col">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5">
                      <MapPin size={16} className="text-[#b32d2d]" />
                      <h4 className="font-black text-sm text-gray-900">Report Location</h4>
                    </div>
                    <a
                      href={`https://www.google.com/maps?q=${modalLat},${modalLng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-bold text-blue-600 hover:text-blue-800 underline"
                    >
                      Open in Google Maps ↗
                    </a>
                  </div>
                  
                  <div className="flex-1 min-h-[220px] rounded-xl overflow-hidden border border-gray-200 relative shadow-inner">
                    <MapContainer 
                      key={selectedReport.id}
                      center={[modalLat, modalLng]} 
                      zoom={17} 
                      style={{ height: '100%', width: '100%' }} 
                      zoomControl={true}
                    >
                      <TileLayer 
                        url={cartoUrl} 
                        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' 
                        maxZoom={19}
                      />

                      <Marker position={[modalLat, modalLng]} icon={redMarkerIcon}>
                        <Popup>
                          <div className="font-bold text-xs">{getCategoryName(selectedReport)}</div>
                          {modalStreet && <div className="text-[10px] text-gray-600">{modalStreet}</div>}
                          <div className="text-[10px] text-gray-500">Brgy. {selectedBrgy}</div>
                        </Popup>
                      </Marker>
                    </MapContainer>
                  </div>
                </div>

              </div>

            </div>

          </div>
        </div>
        );
      })()}

      {/* DISMISSAL REASON MODAL (reason is required) */}
      {dismissModal.isOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[95] p-4 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-gray-100">
            <h3 className="font-extrabold text-base text-gray-900 mb-1">Dismiss Report #{dismissModal.reportId}</h3>
            <p className="text-xs text-gray-500 font-medium mb-4 leading-relaxed">
              Select why this report is being dismissed. The reporter is notified based on the reason you choose.
            </p>

            <label className="block text-xs font-bold text-gray-700 mb-1">
              Dismissal Reason <span className="text-red-500">*</span>
            </label>
            <select
              value={dismissModal.reason}
              onChange={(e) => setDismissModal(prev => ({ ...prev, reason: e.target.value, error: '' }))}
              className="w-full p-2.5 bg-white text-gray-900 border border-gray-300 rounded-lg text-xs font-medium focus:outline-none focus:border-red-500"
            >
              <option value="" disabled style={OPTION_STYLE}>Select a Reason</option>
              {dismissalReasons.map(r => (
                <option key={r.value} value={r.value} style={OPTION_STYLE}>{r.label}</option>
              ))}
            </select>

            {dismissalReasons.length === 0 && (
              <p className="text-[11px] text-gray-400 font-medium mt-2">Loading dismissal reasons...</p>
            )}
            {dismissModal.error && (
              <p className="text-[11px] text-red-600 font-semibold mt-2">{dismissModal.error}</p>
            )}

            <div className="flex items-center gap-2 mt-5">
              <button
                onClick={() => setDismissModal({ isOpen: false, reportId: null, reason: '', error: '' })}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-all active:scale-95 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={submitDismissal}
                className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold text-xs rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                Dismiss Report
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION DECISION MODAL */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100] p-4 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 flex flex-col items-center text-center">
            <div className="p-3 bg-amber-50 text-amber-600 rounded-full mb-4">
              <AlertTriangle size={28} />
            </div>
            
            <h3 className="font-extrabold text-base text-gray-900 mb-1">
              {confirmModal.title}
            </h3>
            
            <p className="text-xs text-gray-500 font-medium mb-6 leading-relaxed">
              {confirmModal.message}
            </p>

            <div className="flex items-center gap-2 w-full">
              <button
                onClick={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-all active:scale-95 cursor-pointer"
              >
                Cancel
              </button>
              
              <button
                onClick={() => {
                  if (confirmModal.action) confirmModal.action();
                  setConfirmModal(prev => ({ ...prev, isOpen: false }));
                }}
                className="flex-1 py-2.5 bg-[#b32d2d] hover:bg-[#8b2323] text-white font-bold text-xs rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                {confirmModal.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}

    </AdminLayout>
  );
}