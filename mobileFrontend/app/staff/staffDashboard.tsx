import React, { useState, useEffect, useCallback } from "react";
import { View, Text, TouchableOpacity, ScrollView, Alert, RefreshControl, Modal, TextInput, ActivityIndicator, Image } from "react-native";
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from 'expo-status-bar';
import { useAuth } from "@/contexts/auth-context";
import NotificationBell from '@/components/NotificationBell';
import { router } from "expo-router";
import * as DocumentPicker from 'expo-document-picker';
import api from '@/api/axios';
import StaffAppointments from "../staff/staffAppointments";
import StaffWalkIn from "../staff/staffWalkin";

interface BusinessSchedule {
  id: number;
  business_date: string;
  open_time: string;
  close_time: string;
  is_open: number;
}

interface StaffAssignment {
  id: number;
  staff_id: number;
  business_date_id: number;
  user?: {
    id: number;
    first_name: string;
    last_name: string;
  };
  business_schedules?: BusinessSchedule;
}

interface Appointment {
  id: number;
  service_id?: number;
  customer_name: string;
  customer_phone: string;
  appointment_date: string;
  appointment_time: string;
  status: string;
  service_name: string;
  duration_minutes: number;
  price: string;
  notes?: string;
  transaction_id: number;
  is_walk_in?: boolean;
  billing_payment_type?: string | null;
}

interface InventoryItem {
  id: number;
  product_id: number;
  product_quantity: number;
  current_usages: number;
  reorder_level: number;
  expiration_date: string;
  products?: {
    id: number;
    product_name: string;
    description: string;
    unit: string;
    unit_size: number;
    estimated_usages_per_unit: number;
    product_image: string | null;
    is_active: number;
    created_at: string;
    updated_at: string;
  };
}

interface WalkIn {
  id: number;
  customer_name: string;
  service_id: number;
  stylist_id: number;
  amount_paid?: number;
  is_finished: number;
  created_at: string;
  updated_at: string;
  services?: {
    id: number;
    service_name: string;
    description: string;
    price: string;
    duration_minutes: number;
    is_multitaskable: number;
    service_status: string;
    created_at: string;
    updated_at: string;
  };
  user?: {
    id: number;
    first_name: string;
    last_name: string;
    profile_image: string | null;
    email: string;
    email_verified_at: string | null;
    phone_number: string;
    role: string;
    created_at: string;
    updated_at: string;
  };
}

interface Remittance {
  id?: number;
  business_date_id: number;
  user_id: number;
  remittance_amount: number;
  created_at?: string;
  updated_at?: string;
  business_schedule?: BusinessSchedule;
  user?: {
    id: number;
    first_name: string;
    last_name: string;
  };
}

interface EmployeeCommission {
  id?: number;
  employee_id: number;
  commission_amount: number;
  created_at?: string;
  updated_at?: string;
  employee?: {
    id: number;
    first_name: string;
    last_name: string;
  };
}

interface LossDamage {
  id?: number;
  date: string;
  incident_type: string;
  category: string;
  amount: number;
  description: string;
  staff_id: number;
  inventory_id?: number | null;
  transaction_id?: number | null;
  status: string;
  created_at?: string;
  updated_at?: string;
}

// TEMP: set to false (or remove) before release
const DEV_BYPASS_REMIT_GATE = true;

// ─────────────────────────────────────────────────────────────
// Price adjustments helpers
// ─────────────────────────────────────────────────────────────
interface PriceAdjustment {
  id: number;
  service_id: number;
  hair_length: string;
  hair_thickness: string;
  additional_price: string | number;
}

interface ServiceWithAdjustments {
  id: number;
  service_price_adjustments?: PriceAdjustment[];
}

const buildAdjustmentMap = (services: ServiceWithAdjustments[]) => {
  const map = new Map<number, PriceAdjustment[]>();
  services.forEach((service) => {
    const adjustments = service.service_price_adjustments || [];
    if (adjustments.length > 0) {
      map.set(service.id, adjustments);
    }
  });
  return map;
};

const getAdditionalPrice = (
  adjustmentMap: Map<number, PriceAdjustment[]>,
  serviceId: number | undefined,
  hairLength: string | null | undefined,
  hairThickness: string | null | undefined
): number => {
  if (!serviceId) return 0;

  const adjustments = adjustmentMap.get(serviceId);
  if (!adjustments || adjustments.length === 0) return 0;

  const normLength = (hairLength || '').toLowerCase().trim();
  const normThickness = (hairThickness || '').toLowerCase().trim();

  const match = adjustments.find(
    (adj) =>
      adj.hair_length.toLowerCase().trim() === normLength &&
      adj.hair_thickness.toLowerCase().trim() === normThickness
  );

  return match ? parseFloat(String(match.additional_price)) || 0 : 0;
};

// ─────────────────────────────────────────────────────────────
// Shared image URL helper
// ─────────────────────────────────────────────────────────────
const BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/api\/?$/, '');

const getImageUrl = (imagePath: string | null | undefined) => {
  if (!imagePath) return null;
  if (imagePath.startsWith('http')) return imagePath;
  if (imagePath.startsWith('/storage/')) return `${BASE_URL}${imagePath}`;
  return `${BASE_URL}/storage/${imagePath}`;
};

// ─────────────────────────────────────────────────────────────
// Time formatting — "HH:mm" or "HH:mm:ss" → "h:mm AM/PM"
// ─────────────────────────────────────────────────────────────
const format12Hour = (time: string | null | undefined): string => {
  if (!time) return '';
  const [hStr, mStr] = time.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(h) || isNaN(m)) return time;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const displayHour = h % 12 || 12;
  return `${displayHour}:${String(m).padStart(2, '0')} ${suffix}`;
};

// ─────────────────────────────────────────────────────────────
// No-show counted amount (shared by earnings logic)
// ─────────────────────────────────────────────────────────────
const getNoShowAmount = (app: Appointment): number => {
  const price = parseFloat(app.price || '0') || 0;
  const paymentType = (app.billing_payment_type || '').toLowerCase();
  if (paymentType === 'remaining') return price;
  return price * 0.5; // downpayment or unknown
};

// ─────────────────────────────────────────────────────────────
// Group per-service rows into one appointment
// ─────────────────────────────────────────────────────────────
interface GroupedAppointment extends Appointment {
  services: { service_id?: number; service_name: string; price: number; duration_minutes: number }[];
}

const groupAppointments = (rows: Appointment[]): GroupedAppointment[] => {
  const map = new Map<number, GroupedAppointment>();

  rows.forEach((row) => {
    const price = parseFloat(row.price) || 0;
    const duration = Number(row.duration_minutes) || 0;
    const service = {
      service_id: row.service_id,
      service_name: row.service_name,
      price,
      duration_minutes: duration,
    };

    const existing = map.get(row.id);
    if (!existing) {
      map.set(row.id, { ...row, price: String(price), duration_minutes: duration, services: [service] });
    } else {
      existing.services.push(service);
      existing.price = String((parseFloat(existing.price) || 0) + price);
      existing.duration_minutes = (Number(existing.duration_minutes) || 0) + duration;
      existing.service_name = existing.services.map((sv) => sv.service_name).join(' + ');
    }
  });

  return Array.from(map.values());
};

// ─────────────────────────────────────────────────────────────
// Incident Report Page
// ─────────────────────────────────────────────────────────────
const IncidentReportPage = ({ onBack, userId, onSuccess }: { onBack: () => void, userId: number, onSuccess?: () => void }) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [staffList, setStaffList] = useState<any[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [isLoadingStaff, setIsLoadingStaff] = useState(true);
  const [isLoadingInventory, setIsLoadingInventory] = useState(true);
  const [formData, setFormData] = useState({
    date: '',
    incident_type: '',
    category: '',
    amount: '',
    description: '',
    staff_id: userId,
    inventory_id: '',
    status: 'reported'
  });

  const incidentTypes = [
    { label: 'Damage', value: 'damage' },
    { label: 'Theft', value: 'theft' },
    { label: 'Others', value: 'others' }
  ];

  const categories = [
    { label: 'Product', value: 'product' },
    { label: 'Service', value: 'service' },
    { label: 'Other', value: 'other' }
  ];

  const fetchStaffList = async () => {
    setIsLoadingStaff(true);
    try {
      const response = await api.get('/employees');
      if (Array.isArray(response.data)) setStaffList(response.data);
    } catch (error) {
      Alert.alert('Error', 'Failed to load staff list');
    } finally {
      setIsLoadingStaff(false);
    }
  };

  const fetchInventoryItems = async () => {
    setIsLoadingInventory(true);
    try {
      const response = await api.get('/inventory');
      if (Array.isArray(response.data)) setInventoryItems(response.data);
    } catch (error) {
      Alert.alert('Error', 'Failed to load inventory items');
    } finally {
      setIsLoadingInventory(false);
    }
  };

  useEffect(() => {
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setFormData(prev => ({ ...prev, date: dateStr, staff_id: userId }));
    fetchStaffList();
    fetchInventoryItems();
  }, [userId]);

  const handleInputChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async () => {
    if (!formData.date) { Alert.alert('Validation Error', 'Please select a date'); return; }
    if (!formData.incident_type) { Alert.alert('Validation Error', 'Please select an incident type'); return; }
    if (!formData.category) { Alert.alert('Validation Error', 'Please select a category'); return; }
    if (!formData.amount || parseFloat(formData.amount) <= 0) { Alert.alert('Validation Error', 'Please enter a valid amount'); return; }
    if (!formData.staff_id) { Alert.alert('Validation Error', 'Please select a staff member'); return; }
    if (!formData.description.trim()) { Alert.alert('Validation Error', 'Please enter a description'); return; }

    setIsSubmitting(true);
    try {
      const submitData = {
        date: formData.date,
        incident_type: formData.incident_type,
        category: formData.category,
        amount: parseFloat(formData.amount),
        description: formData.description.trim(),
        staff_id: parseInt(formData.staff_id.toString()),
        inventory_id: formData.inventory_id ? parseInt(formData.inventory_id) : null,
        status: 'reported'
      };
      await api.post('/report/add', submitData);
      Alert.alert('Success', 'Report submitted successfully!');
      if (onSuccess) onSuccess();
      onBack();
    } catch (error: any) {
      Alert.alert('Error', error.response?.data?.message || 'Failed to submit report. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const Dropdown = ({ label, options, value, onSelect, placeholder }: any) => {
    const [showDropdown, setShowDropdown] = useState(false);
    return (
      <View className="mb-4">
        <Text className="text-gray-700 font-semibold text-sm mb-2">{label} *</Text>
        <TouchableOpacity
          onPress={() => setShowDropdown(!showDropdown)}
          className="flex-row items-center justify-between bg-gray-50 rounded-xl px-4 py-3 border border-gray-200"
        >
          <Text className={value ? 'text-gray-800' : 'text-gray-400'}>
            {value ? options.find((opt: any) => opt.value === value)?.label : placeholder || 'Select...'}
          </Text>
          <Ionicons name={showDropdown ? "chevron-up" : "chevron-down"} size={20} color="#9ca3af" />
        </TouchableOpacity>
        {showDropdown && (
          <View className="mt-2 bg-white rounded-xl border border-gray-200 shadow-lg overflow-hidden">
            {options.map((option: any) => (
              <TouchableOpacity
                key={option.value}
                onPress={() => { onSelect(option.value); setShowDropdown(false); }}
                className={`px-4 py-3 ${value === option.value ? 'bg-pink-50' : ''} ${option !== options[options.length - 1] ? 'border-b border-gray-100' : ''}`}
              >
                <Text className={value === option.value ? 'text-pink-600 font-semibold' : 'text-gray-700'}>
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    );
  };

  const StaffDropdown = ({ label, value, onSelect, placeholder }: any) => {
    const [showDropdown, setShowDropdown] = useState(false);
    const getStaffName = (staffId: number) => {
      const staff = staffList.find(s => s.id === staffId);
      if (!staff) return '';
      return `${staff.first_name} ${staff.last_name}`;
    };
    return (
      <View className="mb-4">
        <Text className="text-gray-700 font-semibold text-sm mb-2">{label} *</Text>
        <TouchableOpacity
          onPress={() => setShowDropdown(!showDropdown)}
          className="flex-row items-center justify-between bg-gray-50 rounded-xl px-4 py-3 border border-gray-200"
        >
          <Text className={value ? 'text-gray-800' : 'text-gray-400'}>
            {value ? getStaffName(value) : placeholder || 'Select staff member...'}
          </Text>
          <Ionicons name={showDropdown ? "chevron-up" : "chevron-down"} size={20} color="#9ca3af" />
        </TouchableOpacity>
        {showDropdown && (
          <View className="mt-2 bg-white rounded-xl border border-gray-200 shadow-lg overflow-hidden">
            {isLoadingStaff ? (
              <View className="px-4 py-3">
                <ActivityIndicator size="small" color="#ec4899" />
                <Text className="text-gray-500 text-xs text-center mt-1">Loading staff...</Text>
              </View>
            ) : staffList.length === 0 ? (
              <View className="px-4 py-3">
                <Text className="text-gray-500 text-xs text-center">No staff members found</Text>
              </View>
            ) : (
              staffList.map((staff) => (
                <TouchableOpacity
                  key={staff.id}
                  onPress={() => { onSelect(staff.id); setShowDropdown(false); }}
                  className={`px-4 py-3 ${value === staff.id ? 'bg-pink-50' : ''} ${staff !== staffList[staffList.length - 1] ? 'border-b border-gray-100' : ''}`}
                >
                  <Text className={value === staff.id ? 'text-pink-600 font-semibold' : 'text-gray-700'}>
                    {staff.first_name} {staff.last_name}
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </View>
        )}
      </View>
    );
  };

  const InventoryDropdown = ({ label, value, onSelect, placeholder }: any) => {
    const [showDropdown, setShowDropdown] = useState(false);
    const [searchText, setSearchText] = useState('');
    const getInventoryName = (inventoryId: number) => {
      const item = inventoryItems.find(i => i.id === inventoryId);
      if (!item) return '';
      return `${item.products?.product_name || 'Unknown'} (Qty: ${item.product_quantity})`;
    };
    const filteredItems = searchText
      ? inventoryItems.filter(item =>
          item.products?.product_name?.toLowerCase().includes(searchText.toLowerCase()) ||
          item.id.toString().includes(searchText))
      : inventoryItems;
    return (
      <View className="mb-4">
        <Text className="text-gray-700 font-semibold text-sm mb-2">{label} (Optional)</Text>
        <TouchableOpacity
          onPress={() => setShowDropdown(!showDropdown)}
          className="flex-row items-center justify-between bg-gray-50 rounded-xl px-4 py-3 border border-gray-200"
        >
          <Text className={value ? 'text-gray-800' : 'text-gray-400'}>
            {value ? getInventoryName(value) : placeholder || 'Select inventory item...'}
          </Text>
          <Ionicons name={showDropdown ? "chevron-up" : "chevron-down"} size={20} color="#9ca3af" />
        </TouchableOpacity>
        {showDropdown && (
          <View className="mt-2 bg-white rounded-xl border border-gray-200 shadow-lg overflow-hidden max-h-64">
            <View className="px-4 py-2 border-b border-gray-100">
              <View className="flex-row items-center bg-gray-50 rounded-lg px-3 py-2">
                <Ionicons name="search" size={18} color="#9ca3af" />
                <TextInput
                  value={searchText}
                  onChangeText={setSearchText}
                  placeholder="Search inventory..."
                  className="flex-1 ml-2 text-gray-700 text-sm"
                />
                {searchText ? (
                  <TouchableOpacity onPress={() => setSearchText('')}>
                    <Ionicons name="close-circle" size={18} color="#9ca3af" />
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
            {isLoadingInventory ? (
              <View className="px-4 py-4">
                <ActivityIndicator size="small" color="#ec4899" />
                <Text className="text-gray-500 text-xs text-center mt-1">Loading inventory...</Text>
              </View>
            ) : filteredItems.length === 0 ? (
              <View className="px-4 py-4">
                <Text className="text-gray-500 text-xs text-center">No inventory items found</Text>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} className="max-h-48">
                {filteredItems.map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => { onSelect(item.id.toString()); setShowDropdown(false); setSearchText(''); }}
                    className={`px-4 py-3 ${value === item.id.toString() ? 'bg-pink-50' : ''} ${item !== filteredItems[filteredItems.length - 1] ? 'border-b border-gray-100' : ''}`}
                  >
                    <View>
                      <Text className={value === item.id.toString() ? 'text-pink-600 font-semibold' : 'text-gray-700'}>
                        {item.products?.product_name || 'Unknown Product'}
                      </Text>
                      <View className="flex-row items-center mt-1">
                        <Text className="text-xs text-gray-500">
                          #{item.id} • Qty: {item.product_quantity} • Unit: {item.products?.unit || 'N/A'}
                        </Text>
                      </View>
                      <View className="flex-row items-center mt-0.5">
                        <Text className="text-xs text-gray-400">
                          Uses: {item.current_usages} / {item.products?.estimated_usages_per_unit || 0}
                        </Text>
                        <Text className="text-xs text-gray-400 ml-2">
                          Exp: {item.expiration_date}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <View className="flex-1 bg-gray-50">
      <View className="px-5 pt-12 pb-4" style={{ backgroundColor: '#dc2626' }}>
        <View className="flex-row items-center justify-between">
          <TouchableOpacity onPress={onBack} className="p-1">
            <Ionicons name="arrow-back" size={24} color="white" />
          </TouchableOpacity>
          <Text className="text-white text-lg font-semibold">Report Incident</Text>
          <View style={{ width: 32 }} />
        </View>
      </View>

      <ScrollView className="flex-1 p-5" showsVerticalScrollIndicator={false}>
        <View className="bg-white rounded-2xl p-5 shadow-sm mb-5">
          <View className="items-center mb-5">
            <View className="w-16 h-16 bg-red-100 rounded-full items-center justify-center mb-3">
              <Ionicons name="alert-circle" size={32} color="#ef4444" />
            </View>
            <Text className="text-gray-800 text-lg font-semibold text-center">Report an Incident</Text>
            <Text className="text-gray-500 text-sm text-center mt-1">Report damage, theft, or other incidents</Text>
          </View>

          <View className="mb-4">
            <Text className="text-gray-700 font-semibold text-sm mb-2">Date *</Text>
            <View className="flex-row items-center bg-gray-50 rounded-xl px-4 py-3 border border-gray-200">
              <Ionicons name="calendar-outline" size={20} color="#9ca3af" />
              <TextInput
                value={formData.date}
                onChangeText={(text) => handleInputChange('date', text)}
                placeholder="YYYY-MM-DD"
                className="flex-1 ml-2 text-gray-800"
              />
            </View>
          </View>

          <Dropdown label="Incident Type" options={incidentTypes} value={formData.incident_type} onSelect={(value: string) => handleInputChange('incident_type', value)} placeholder="Select incident type..." />
          <Dropdown label="Category" options={categories} value={formData.category} onSelect={(value: string) => handleInputChange('category', value)} placeholder="Select category..." />

          <View className="mb-4">
            <Text className="text-gray-700 font-semibold text-sm mb-2">Amount (₱) *</Text>
            <View className="flex-row items-center bg-gray-50 rounded-xl px-4 py-3 border border-gray-200">
              <Text className="text-gray-800 font-bold text-lg mr-2">₱</Text>
              <TextInput
                value={formData.amount}
                onChangeText={(text) => handleInputChange('amount', text)}
                placeholder="0.00"
                keyboardType="numeric"
                className="flex-1 text-lg text-gray-800"
              />
            </View>
            <Text className="text-gray-400 text-xs mt-1">Enter the estimated amount of loss or damage</Text>
          </View>

          <InventoryDropdown label="Inventory Item" value={formData.inventory_id} onSelect={(value: string) => handleInputChange('inventory_id', value)} placeholder="Select inventory item (optional)..." />
          <StaffDropdown label="Staff Member" value={formData.staff_id} onSelect={(value: number) => handleInputChange('staff_id', value.toString())} placeholder="Select staff member..." />

          <View className="mb-4">
            <Text className="text-gray-700 font-semibold text-sm mb-2">Description *</Text>
            <TextInput
              value={formData.description}
              onChangeText={(text) => handleInputChange('description', text)}
              placeholder="Describe the incident in detail..."
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              className="border border-gray-200 rounded-xl p-3 text-gray-700 min-h-[120px]"
            />
          </View>

          <View className="bg-gray-50 rounded-xl p-3 mb-4 border border-gray-200">
            <View className="flex-row items-center gap-2">
              <Ionicons name="information-circle-outline" size={18} color="#6b7280" />
              <Text className="text-gray-600 text-sm">Status: <Text className="font-semibold">Reported</Text> (default)</Text>
            </View>
          </View>

          <View className="bg-yellow-50 rounded-xl p-3 mb-4 border border-yellow-200">
            <View className="flex-row items-start gap-2">
              <Ionicons name="information-circle-outline" size={18} color="#eab308" />
              <Text className="text-yellow-700 text-xs flex-1">
                Please provide accurate information about the incident. This report will be reviewed by the management.
              </Text>
            </View>
          </View>

          <View className="flex-row gap-3">
            <TouchableOpacity onPress={onBack} className="flex-1 py-3 rounded-xl border border-gray-300 bg-white">
              <Text className="text-gray-700 text-center font-semibold">Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={isSubmitting}
              className="flex-1 py-3 rounded-xl"
              style={{ backgroundColor: isSubmitting ? '#f87171' : '#dc2626' }}
            >
              <Text className="text-white text-center font-semibold">
                {isSubmitting ? 'Submitting...' : 'Submit Report'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

// ─────────────────────────────────────────────────────────────
// Earnings Breakdown Page
// ─────────────────────────────────────────────────────────────
interface EarningLine {
  key: string;
  type: 'completed' | 'no-show' | 'walk-in';
  title: string;
  subtitle: string;
  date: string; // YYYY-MM-DD
  revenue: number;
}

const EARNING_GROUPS: { type: EarningLine['type']; label: string; icon: any; color: string; bg: string }[] = [
  { type: 'completed', label: 'Completed Appointments', icon: 'checkmark-circle', color: '#3b82f6', bg: 'bg-blue-50' },
  { type: 'no-show', label: 'No-Show Appointments', icon: 'close-circle', color: '#ef4444', bg: 'bg-red-50' },
  { type: 'walk-in', label: 'Walk-ins', icon: 'person-add', color: '#10b981', bg: 'bg-green-50' },
];

const formatShortDate = (dateStr: string) => {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
};

const EarningsBreakdownPage = ({
  onBack, lines, commissionRate, todayStr,
}: {
  onBack: () => void;
  lines: EarningLine[];
  commissionRate: number;
  todayStr: string;
}) => {
  const [range, setRange] = useState<'today' | 'all'>('all');

  const visible = range === 'today' ? lines.filter((l) => l.date === todayStr) : lines;
  const sum = (arr: EarningLine[]) => arr.reduce((s, l) => s + l.revenue, 0);
  const totalRevenue = sum(visible);
  const totalCommission = totalRevenue * commissionRate;
  const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <View className="flex-1 bg-gray-50">
      <View className="px-5 pt-12 pb-4" style={{ backgroundColor: '#ec4899' }}>
        <View className="flex-row items-center justify-between">
          <TouchableOpacity onPress={onBack} className="p-1">
            <Ionicons name="arrow-back" size={24} color="white" />
          </TouchableOpacity>
          <Text className="text-white text-lg font-semibold">Earnings Breakdown</Text>
          <View style={{ width: 32 }} />
        </View>
      </View>

      <ScrollView className="flex-1 p-5" showsVerticalScrollIndicator={false}>
        {/* Range toggle */}
        <View className="flex-row bg-gray-200 rounded-xl p-1 mb-4">
          {([['today', 'Today'], ['all', 'All Time']] as const).map(([value, label]) => (
            <TouchableOpacity
              key={value}
              onPress={() => setRange(value)}
              className={`flex-1 py-2 rounded-lg ${range === value ? 'bg-white' : ''}`}
            >
              <Text className={`text-center text-sm font-semibold ${range === value ? 'text-pink-600' : 'text-gray-500'}`}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Summary */}
        <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: '#ec4899' }}>
          <Text className="text-white opacity-90 text-sm">Commission Earned</Text>
          <Text className="text-white text-4xl font-bold mt-1">{peso(totalCommission)}</Text>
          <View className="flex-row justify-between mt-4 pt-3 border-t border-white/30">
            <View>
              <Text className="text-white opacity-75 text-xs">Counted Revenue</Text>
              <Text className="text-white font-semibold">{peso(totalRevenue)}</Text>
            </View>
            <View className="items-end">
              <Text className="text-white opacity-75 text-xs">Commission Rate</Text>
              <Text className="text-white font-semibold">{(commissionRate * 100).toFixed(0)}%</Text>
            </View>
          </View>
        </View>

        {/* Per-category totals */}
        <View className="bg-white rounded-2xl p-4 mb-4 shadow-sm">
          <Text className="text-gray-800 font-bold mb-3">By Category</Text>
          {EARNING_GROUPS.map((g, idx) => {
            const items = visible.filter((l) => l.type === g.type);
            const rev = sum(items);
            return (
              <View
                key={g.type}
                className={`flex-row items-center py-3 ${idx < EARNING_GROUPS.length - 1 ? 'border-b border-gray-100' : ''}`}
              >
                <View className={`w-9 h-9 rounded-full items-center justify-center ${g.bg}`}>
                  <Ionicons name={g.icon} size={18} color={g.color} />
                </View>
                <View className="flex-1 ml-3">
                  <Text className="text-gray-800 font-semibold text-sm">{g.label}</Text>
                  <Text className="text-gray-400 text-xs">
                    {items.length} service{items.length !== 1 ? 's' : ''} • {peso(rev)} revenue
                  </Text>
                </View>
                <Text className="text-pink-600 font-bold">{peso(rev * commissionRate)}</Text>
              </View>
            );
          })}
        </View>

        {/* Itemized list */}
        {visible.length === 0 ? (
          <View className="bg-white rounded-2xl p-8 items-center mb-6">
            <Ionicons name="receipt-outline" size={44} color="#d1d5db" />
            <Text className="text-gray-400 mt-3 text-center">No earnings to show for this period</Text>
          </View>
        ) : (
          EARNING_GROUPS.map((g) => {
            const items = visible.filter((l) => l.type === g.type);
            if (items.length === 0) return null;
            return (
              <View key={g.type} className="mb-4">
                <Text className="text-gray-700 font-semibold mb-2">{g.label}</Text>
                {items.map((line) => (
                  <View key={line.key} className={`${g.bg} rounded-xl p-3 mb-2`}>
                    <View className="flex-row justify-between items-center">
                      <View className="flex-1 pr-3">
                        <Text className="text-gray-800 font-semibold">{line.title}</Text>
                        <Text className="text-gray-500 text-xs">
                          {line.subtitle} • {formatShortDate(line.date)}
                        </Text>
                      </View>
                      <View className="items-end">
                        <Text className="text-gray-800 font-bold">{peso(line.revenue)}</Text>
                        <Text className="text-pink-600 text-xs font-semibold">
                          +{peso(line.revenue * commissionRate)}
                        </Text>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            );
          })
        )}

        <View className="bg-gray-50 rounded-xl p-3 mb-8 border border-gray-200">
          <Text className="text-gray-500 text-xs">
            Earnings count completed appointments, no-shows (downpayment/remaining rules apply) and finished walk-ins. Confirmed appointments aren't counted until completed.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
};

// ─────────────────────────────────────────────────────────────
// Remit Profit Page
// ─────────────────────────────────────────────────────────────
const RemitProfitPage = ({
  onBack, onSubmit, staffName, earnings, totalProfit,
  remitAmount, onRemitAmountChange, isSubmitting,
  completedAppointments, completedWalkIns, formatTime,
}: {
  onBack: () => void;
  onSubmit: () => void;
  staffName: string;
  earnings: any;
  totalProfit: number;
  remitAmount: number;
  onRemitAmountChange: (n: number) => void;
  isSubmitting: boolean;
  completedAppointments: Appointment[];
  completedWalkIns: WalkIn[];
  formatTime: (t: string) => string;
}) => {
  const [amountText, setAmountText] = useState(String(remitAmount));

  // Keep the input in sync when the amount is recalculated from fresh data
  useEffect(() => {
    if (parseFloat(amountText) !== remitAmount) setAmountText(String(remitAmount));
  }, [remitAmount]);

  const handleChange = (text: string) => {
    setAmountText(text);
    onRemitAmountChange(parseFloat(text) || 0);
  };

  const disabled = isSubmitting || earnings.totalCount === 0;

  return (
    <View className="flex-1 bg-gray-50">
      <View className="px-5 pt-12 pb-4" style={{ backgroundColor: '#ec4899' }}>
        <View className="flex-row items-center justify-between">
          <TouchableOpacity onPress={onBack} className="p-1" disabled={isSubmitting}>
            <Ionicons name="arrow-back" size={24} color="white" />
          </TouchableOpacity>
          <Text className="text-white text-lg font-semibold">Remit Profit</Text>
          <View style={{ width: 32 }} />
        </View>
      </View>

      <ScrollView className="flex-1 p-5" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 30 }}>
        <Text className="text-gray-500 text-sm mb-3">Today's Remittance Summary</Text>

        <View className="bg-pink-50 rounded-xl p-3 mb-4">
          <View className="flex-row items-center gap-2">
            <Ionicons name="person-circle-outline" size={18} color="#ec4899" />
            <Text className="text-pink-700 text-sm">
              Submitting as <Text className="font-bold">{staffName}</Text>
            </Text>
          </View>
        </View>

        <View className="bg-white rounded-2xl p-4 mb-4 shadow-sm">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-gray-600">Appointments Completed</Text>
            <Text className="text-blue-600 font-bold">{earnings.completedCount ?? 0}</Text>
          </View>
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-gray-600">Appointments No-Show</Text>
            <Text className="text-red-600 font-bold">{earnings.noShowCount ?? 0}</Text>
          </View>
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-gray-600">Walk-ins Completed</Text>
            <Text className="text-green-600 font-bold">{earnings.walkInCount}</Text>
          </View>
          <View className="flex-row justify-between items-center mb-2 border-t border-gray-200 pt-2">
            <Text className="text-gray-600">Total Services</Text>
            <Text className="text-pink-600 font-bold">{earnings.totalCount}</Text>
          </View>
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-gray-600">Appointment Earnings</Text>
            <Text className="text-blue-600 font-bold text-lg">₱{earnings.appointmentEarnings.toLocaleString()}</Text>
          </View>
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-gray-600">Walk-in Earnings</Text>
            <Text className="text-green-600 font-bold text-lg">₱{earnings.walkInEarnings.toLocaleString()}</Text>
          </View>
          <View className="flex-row justify-between items-center mb-2 border-t border-gray-200 pt-2">
            <Text className="text-gray-600 font-bold">Total Earnings</Text>
            <Text className="text-pink-600 font-bold text-lg">₱{earnings.totalEarnings.toLocaleString()}</Text>
          </View>

          <View className="mt-2 bg-pink-50 rounded-xl p-3">
            <Text className="text-gray-700 font-semibold text-sm mb-2">Commission Calculation</Text>
            <View className="flex-row justify-between items-center mb-1">
              <Text className="text-gray-600 text-xs">Commission Rate</Text>
              <Text className="text-pink-600 font-bold">{earnings.commissionRate * 100}%</Text>
            </View>
            <View className="flex-row justify-between items-center mb-1">
              <Text className="text-gray-600 text-xs">Applied to Total Earnings</Text>
              <Text className="text-pink-600 font-bold">✓</Text>
            </View>
            <View className="flex-row justify-between items-center pt-1 border-t border-pink-200">
              <Text className="text-gray-700 font-semibold">Commission Amount</Text>
              <Text className="text-orange-600 font-bold text-lg">₱{earnings.commissionEarnings.toLocaleString()}</Text>
            </View>
          </View>

          <View className="border-t border-gray-200 pt-2 mt-2">
            <View className="flex-row justify-between items-center">
              <Text className="text-gray-800 font-bold">Total Profit to Remit</Text>
              <Text className="text-pink-600 font-bold text-xl">₱{totalProfit.toLocaleString()}</Text>
            </View>
            <Text className="text-gray-400 text-xs mt-1">
              Total Earnings - Commission ({earnings.commissionRate * 100}%)
            </Text>
          </View>
        </View>

        {completedAppointments.length > 0 && (
          <View className="mb-4">
            <Text className="text-gray-700 font-semibold mb-2">Today's Completed Appointments</Text>
            {completedAppointments.map((app) => (
              <View key={app.id} className="bg-blue-50 rounded-xl p-3 mb-2">
                <View className="flex-row justify-between items-center">
                  <View>
                    <Text className="text-gray-800 font-semibold">{app.service_name}</Text>
                    <Text className="text-gray-500 text-xs">
                      {app.customer_name} • {formatTime(app.appointment_time)}
                    </Text>
                  </View>
                  <Text className="text-blue-600 font-bold">₱{parseFloat(app.price).toLocaleString()}</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {completedWalkIns.length > 0 && (
          <View className="mb-4">
            <Text className="text-gray-700 font-semibold mb-2">Today's Completed Walk-ins</Text>
            {completedWalkIns.map((walkIn) => (
              <View key={walkIn.id} className="bg-green-50 rounded-xl p-3 mb-2">
                <View className="flex-row justify-between items-center">
                  <View>
                    <Text className="text-gray-800 font-semibold">{walkIn.services?.service_name || 'Unknown Service'}</Text>
                    <Text className="text-gray-500 text-xs">{walkIn.customer_name} • Walk-in</Text>
                  </View>
                  <Text className="text-green-600 font-bold">₱{parseFloat(walkIn.services?.price || '0').toLocaleString()}</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {completedAppointments.length === 0 && completedWalkIns.length === 0 && (
          <View className="bg-yellow-50 rounded-xl p-4 mb-4">
            <Text className="text-yellow-600 text-center">No completed appointments or walk-ins for today</Text>
          </View>
        )}

        <View className="mb-4">
          <Text className="text-gray-700 font-semibold mb-2">Remittance Amount</Text>
          <View className="flex-row items-center bg-white rounded-xl px-4 py-3 border border-gray-200">
            <Text className="text-gray-800 font-bold text-lg mr-2">₱</Text>
            <TextInput
              value={amountText}
              onChangeText={handleChange}
              keyboardType="numeric"
              className="flex-1 text-lg text-gray-800"
            />
          </View>
          <Text className="text-gray-400 text-xs mt-1">Amount to be remitted (Total Earnings - Commission)</Text>
        </View>

        <View className="flex-row gap-3">
          <TouchableOpacity onPress={onBack} disabled={isSubmitting} className="flex-1 py-3 rounded-xl border border-gray-300 bg-white">
            <Text className="text-gray-700 text-center font-semibold">Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onSubmit}
            disabled={disabled}
            className="flex-1 py-3 rounded-xl"
            style={{ backgroundColor: disabled ? '#9ca3af' : '#ec4899' }}
          >
            <Text className="text-white text-center font-semibold">
              {isSubmitting ? 'Submitting...' : 'Submit Remittance'}
            </Text>
          </TouchableOpacity>
        </View>

        {earnings.totalCount === 0 && (
          <Text className="text-gray-400 text-xs text-center mt-2">No completed or no-show services to remit</Text>
        )}
      </ScrollView>
    </View>
  );
};

// ─────────────────────────────────────────────────────────────
// Change Password Section
// ─────────────────────────────────────────────────────────────
const ChangePasswordSection = ({ onBack, userId }: { onBack: () => void, userId: number }) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  const handleUpdatePassword = async () => {
    if (!password || !confirmPassword) { Alert.alert("Error", "Please fill in all fields."); return; }
    if (password !== confirmPassword) { Alert.alert("Error", "Passwords do not match."); return; }
    if (password.length < 6) { Alert.alert("Error", "Password must be at least 6 characters long."); return; }

    setIsUpdatingPassword(true);
    try {
      await api.post(`/user/${userId}/password`, {
        password: password,
        password_confirmation: confirmPassword
      });
      Alert.alert("Success", "Password updated successfully!");
      onBack();
    } catch (error: any) {
      Alert.alert("Error", error.response?.data?.message || "Failed to update password. Please try again.");
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  return (
    <View className="flex-1 bg-gray-50">
      <View className="px-5 pt-12 pb-4" style={{ backgroundColor: '#ec4899' }}>
        <View className="flex-row items-center justify-between">
          <TouchableOpacity onPress={onBack} className="p-1">
            <Ionicons name="arrow-back" size={24} color="white" />
          </TouchableOpacity>
          <Text className="text-white text-lg font-semibold">Change Password</Text>
          <View style={{ width: 32 }} />
        </View>
      </View>

      <ScrollView className="flex-1 p-5">
        <View className="bg-white rounded-2xl p-6 shadow-sm mb-5">
          <View className="items-center mb-6">
            <View className="w-20 h-20 bg-pink-100 rounded-full items-center justify-center mb-3">
              <Ionicons name="lock-closed-outline" size={40} color="#ec4899" />
            </View>
            <Text className="text-gray-800 text-lg font-semibold text-center">Update Your Password</Text>
            <Text className="text-gray-500 text-sm text-center mt-1">Choose a strong password to keep your account secure</Text>
          </View>

          <View className="space-y-4">
            <View>
              <Text className="text-gray-700 text-sm font-semibold mb-2">New Password *</Text>
              <View className="flex-row items-center border border-gray-200 rounded-lg px-3 bg-gray-50">
                <Ionicons name="lock-closed-outline" size={18} color="#9ca3af" />
                <TextInput
                  secureTextEntry
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Enter new password"
                  placeholderTextColor="#9ca3af"
                  className="flex-1 py-3 ml-2 text-gray-800"
                />
              </View>
              <Text className="text-xs text-gray-500 mt-1">Minimum 6 characters</Text>
            </View>

            <View>
              <Text className="text-gray-700 text-sm font-semibold mb-2">Confirm Password *</Text>
              <View className="flex-row items-center border border-gray-200 rounded-lg px-3 bg-gray-50">
                <Ionicons name="lock-closed-outline" size={18} color="#9ca3af" />
                <TextInput
                  secureTextEntry
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Confirm your new password"
                  placeholderTextColor="#9ca3af"
                  className="flex-1 py-3 ml-2 text-gray-800"
                />
              </View>
            </View>

            {password !== confirmPassword && confirmPassword !== '' && (
              <View className="bg-red-50 border border-red-200 rounded-lg p-3 flex-row items-center gap-2">
                <Ionicons name="alert-circle" size={16} color="#ef4444" />
                <Text className="text-red-600 text-sm">Passwords do not match</Text>
              </View>
            )}

            {password.length > 0 && password.length < 6 && (
              <View className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 flex-row items-center gap-2">
                <Ionicons name="alert-circle" size={16} color="#eab308" />
                <Text className="text-yellow-600 text-sm">Password must be at least 6 characters</Text>
              </View>
            )}
          </View>
        </View>

        <View className="flex-row gap-3 mb-5">
          <TouchableOpacity onPress={onBack} className="flex-1 py-3 rounded-xl border border-gray-300 bg-white">
            <Text className="text-gray-700 text-center font-semibold">Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleUpdatePassword}
            disabled={isUpdatingPassword || !password || !confirmPassword || password !== confirmPassword || password.length < 6}
            className="flex-1 py-3 rounded-xl"
            style={{
              backgroundColor: (isUpdatingPassword || !password || !confirmPassword || password !== confirmPassword || password.length < 6)
                ? '#f9a8d4' : '#ec4899'
            }}
          >
            <Text className="text-white text-center font-semibold">
              {isUpdatingPassword ? 'Updating...' : 'Update Password'}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
};

// ─────────────────────────────────────────────────────────────
// Update Phone Section
// ─────────────────────────────────────────────────────────────
const UpdatePhoneSection = ({ onBack, currentPhone, userId }: { onBack: () => void, currentPhone: string, userId: number }) => {
  const [phoneNumber, setPhoneNumber] = useState(currentPhone || '');
  const [isUpdatingPhone, setIsUpdatingPhone] = useState(false);

  const handleUpdatePhone = async () => {
    if (!phoneNumber.trim()) { Alert.alert("Error", "Please enter a phone number."); return; }
    if (!/^[0-9]{10,11}$/.test(phoneNumber.trim())) {
      Alert.alert("Error", "Please enter a valid phone number (10-11 digits).");
      return;
    }

    setIsUpdatingPhone(true);
    try {
      await api.post(`/user/${userId}/phone`, {
        phone_number: phoneNumber.trim()
      });
      Alert.alert("Success", "Phone number updated successfully!");
      onBack();
    } catch (error: any) {
      Alert.alert("Error", error.response?.data?.message || "Failed to update phone number.");
    } finally {
      setIsUpdatingPhone(false);
    }
  };

  return (
    <View className="flex-1 bg-gray-50">
      <View className="px-5 pt-12 pb-4" style={{ backgroundColor: '#ec4899' }}>
        <View className="flex-row items-center justify-between">
          <TouchableOpacity onPress={onBack} className="p-1">
            <Ionicons name="arrow-back" size={24} color="white" />
          </TouchableOpacity>
          <Text className="text-white text-lg font-semibold">Update Phone Number</Text>
          <View style={{ width: 32 }} />
        </View>
      </View>

      <ScrollView className="flex-1 p-5">
        <View className="bg-white rounded-2xl p-6 shadow-sm mb-5">
          <View className="items-center mb-6">
            <View className="w-20 h-20 bg-pink-100 rounded-full items-center justify-center mb-3">
              <Ionicons name="call-outline" size={40} color="#ec4899" />
            </View>
            <Text className="text-gray-800 text-lg font-semibold text-center">Update Phone Number</Text>
            <Text className="text-gray-500 text-sm text-center mt-1">Enter your new phone number below</Text>
          </View>

          <View>
            <Text className="text-gray-700 text-sm font-semibold mb-2">Phone Number *</Text>
            <View className="flex-row items-center border border-gray-200 rounded-lg px-3 bg-gray-50">
              <Ionicons name="call-outline" size={18} color="#9ca3af" />
              <TextInput
                value={phoneNumber}
                onChangeText={setPhoneNumber}
                placeholder="Enter phone number"
                placeholderTextColor="#9ca3af"
                keyboardType="phone-pad"
                className="flex-1 py-3 ml-2 text-gray-800"
              />
            </View>
            <Text className="text-xs text-gray-500 mt-1">Enter 10-11 digit phone number</Text>
          </View>
        </View>

        <View className="flex-row gap-3 mb-5">
          <TouchableOpacity onPress={onBack} className="flex-1 py-3 rounded-xl border border-gray-300 bg-white">
            <Text className="text-gray-700 text-center font-semibold">Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleUpdatePhone}
            disabled={isUpdatingPhone || !phoneNumber.trim()}
            className="flex-1 py-3 rounded-xl"
            style={{
              backgroundColor: (isUpdatingPhone || !phoneNumber.trim()) ? '#f9a8d4' : '#ec4899'
            }}
          >
            <Text className="text-white text-center font-semibold">
              {isUpdatingPhone ? 'Updating...' : 'Update Phone Number'}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
};

// ─────────────────────────────────────────────────────────────
// Profile Page
// ─────────────────────────────────────────────────────────────
const ProfilePage = ({
  onBack,
  userId,
  userData,
  onProfileImageUpdated,
}: {
  onBack: () => void;
  userId: number;
  userData: any;
  onProfileImageUpdated: (newPath: string) => void;
}) => {
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showUpdatePhone, setShowUpdatePhone] = useState(false);
  const [resolvedUserId, setResolvedUserId] = useState<number | null>(userId || userData?.id || null);

  useEffect(() => {
    if (userId) setResolvedUserId(userId);
    else if (userData?.id) setResolvedUserId(userData.id);
  }, [userId, userData?.id]);

  const pickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/jpeg', 'image/png', 'image/jpg', 'image/gif'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (asset) uploadProfileImage(asset.uri, asset.name || 'profile.jpg', asset.mimeType || 'image/jpeg');
    } catch (error) {
      Alert.alert('Error', 'Failed to select image. Please try again.');
    }
  };

  const uploadProfileImage = async (uri: string, fileName: string, mimeType: string) => {
    const targetUserId = resolvedUserId || userId || userData?.id;
    if (!targetUserId) {
      Alert.alert('Error', 'Unable to determine your account. Please log out and log in again.');
      return;
    }
    setIsUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append('profile_image', { uri, name: fileName, type: mimeType } as any);
      const response = await api.post(`/profile/add/${targetUserId}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      let newPath: string | null = response.data?.profile_image ?? null;
      try {
        const userResponse = await api.get('/user');
        if (userResponse.data?.profile_image) newPath = userResponse.data.profile_image;
      } catch (e) {
        // silently ignore
      }
      if (newPath) onProfileImageUpdated(newPath);
      Alert.alert('Success', 'Profile picture updated successfully!');
    } catch (error: any) {
      Alert.alert('Error', error.response?.data?.message || 'Failed to upload profile picture.');
    } finally {
      setIsUploadingImage(false);
    }
  };

  const displayImage = getImageUrl(userData?.profile_image);

  if (showChangePassword) {
    return <ChangePasswordSection onBack={() => setShowChangePassword(false)} userId={userId} />;
  }

  if (showUpdatePhone) {
    return <UpdatePhoneSection onBack={() => setShowUpdatePhone(false)} currentPhone={userData?.phone_number || ''} userId={userId} />;
  }

  return (
    <View className="flex-1 bg-gray-50">
      <View className="px-5 pt-12 pb-4" style={{ backgroundColor: '#ec4899' }}>
        <View className="flex-row items-center">
          <TouchableOpacity onPress={onBack} className="p-1 mr-3">
            <Ionicons name="arrow-back" size={24} color="white" />
          </TouchableOpacity>
          <Text className="text-white text-lg font-semibold">Profile</Text>
        </View>
      </View>

      <ScrollView className="flex-1 p-5">
        <View className="bg-white rounded-2xl p-6 items-center shadow-sm mb-5">
          <TouchableOpacity onPress={pickDocument} className="mb-4">
            {displayImage ? (
              <Image source={{ uri: displayImage }} className="w-24 h-24 rounded-full border-4 border-pink-200" resizeMode="cover" />
            ) : (
              <View className="w-24 h-24 bg-pink-100 rounded-full items-center justify-center border-4 border-pink-200">
                <Ionicons name="person" size={50} color="#ec4899" />
              </View>
            )}
            {isUploadingImage && (
              <View className="absolute inset-0 bg-black/50 rounded-full items-center justify-center">
                <ActivityIndicator size="large" color="white" />
              </View>
            )}
            <View className="absolute bottom-0 right-0 bg-pink-500 rounded-full p-2 border-2 border-white">
              <Ionicons name="camera" size={16} color="white" />
            </View>
          </TouchableOpacity>

          <Text className="text-xl font-bold text-gray-800">
            {userData?.first_name} {userData?.last_name}
          </Text>
          <Text className="text-gray-500 text-sm">Salon Staff</Text>
          <Text className="text-gray-400 text-sm mt-2">{userData?.email}</Text>
          <Text className="text-gray-400 text-sm">{userData?.phone_number}</Text>
        </View>

        <View className="bg-white rounded-2xl overflow-hidden shadow-sm">
          <TouchableOpacity className="flex-row items-center px-5 py-4 border-b border-gray-100" onPress={pickDocument}>
            <Ionicons name="image-outline" size={22} color="#ec4899" />
            <Text className="ml-3 flex-1 text-gray-700">Change Profile Picture</Text>
            <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
          </TouchableOpacity>

          <TouchableOpacity className="flex-row items-center px-5 py-4 border-b border-gray-100" onPress={() => setShowUpdatePhone(true)}>
            <Ionicons name="call-outline" size={22} color="#ec4899" />
            <Text className="ml-3 flex-1 text-gray-700">Update Phone Number</Text>
            <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
          </TouchableOpacity>

          <TouchableOpacity className="flex-row items-center px-5 py-4" onPress={() => setShowChangePassword(true)}>
            <Ionicons name="lock-closed-outline" size={22} color="#ec4899" />
            <Text className="ml-3 flex-1 text-gray-700">Change Password</Text>
            <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
};

// ─────────────────────────────────────────────────────────────
// Main Dashboard
// ─────────────────────────────────────────────────────────────
export default function StaffDashboard() {
  const [activeTab, setActiveTab] = useState<'home' | 'appointments' | 'walkin' | 'settings' | 'profile'>('home');
  const [refreshing, setRefreshing] = useState(false);

  const insets = useSafeAreaInsets();

  // Remittance states
  const [showRemitPage, setShowRemitPage] = useState(false);
  const [showEarningsPage, setShowEarningsPage] = useState(false);
  const [isSubmittingRemit, setIsSubmittingRemit] = useState(false);
  const [totalProfit, setTotalProfit] = useState(0);
  const [remitAmount, setRemitAmount] = useState(0);
  const [isLoadingRemit, setIsLoadingRemit] = useState(false);

  // ✅ Guard state for one-remit-per-day
  const [hasRemittedToday, setHasRemittedToday] = useState(false);
  // ✅ Ticks once a minute so the "after close" check flips without a manual refresh
  const [nowTick, setNowTick] = useState(0);

  // Report states
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportAppointment, setReportAppointment] = useState<Appointment | null>(null);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [reportFormData, setReportFormData] = useState({
    incident_type: '',
    category: '',
    amount: '',
    description: '',
    inventory_id: '',
    transaction_id: ''
  });
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  const [showReportPage, setShowReportPage] = useState(false);

  const [staffAppointments, setStaffAppointments] = useState<Appointment[]>([]);
  const [employeeCommissions, setEmployeeCommissions] = useState<EmployeeCommission[]>([]);
  const [remittances, setRemittances] = useState<Remittance[]>([]);
  const [walkIns, setWalkIns] = useState<WalkIn[]>([]);
  const [lossDamages, setLossDamages] = useState<LossDamage[]>([]);
  const [userData, setUserData] = useState<any>(null);

  // One entry per appointment (multi-service appointments merged)
  const groupedAppointments = groupAppointments(staffAppointments);

  // ✅ Price adjustments cache
  const [adjustmentMap, setAdjustmentMap] = useState<Map<number, PriceAdjustment[]>>(new Map());

  const [profileImage, setProfileImage] = useState<string | null>(null);

  // Schedule state
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [businessSchedules, setBusinessSchedules] = useState<BusinessSchedule[]>([]);
  const [staffAssignments, setStaffAssignments] = useState<StaffAssignment[]>([]);
  const [showScheduleOptionsModal, setShowScheduleOptionsModal] = useState(false);
  const [selectedSchedule, setSelectedSchedule] = useState<BusinessSchedule | null>(null);

  const { user, logout } = useAuth();

  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const weekDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const fetchUserData = async () => {
    try {
      const response = await api.get('/user');
      setUserData(response.data);
      return response.data;
    } catch (error) {
      return null;
    }
  };

  const fetchPriceAdjustments = async () => {
    try {
      const response = await api.get('/services/price/adjustment');
      if (Array.isArray(response.data)) {
        setAdjustmentMap(buildAdjustmentMap(response.data));
      }
    } catch (error) {
      // silently ignore — fall back to base prices
    }
  };

  const fetchStaffAppointments = async () => {
    try {
      const userData = user;
      if (!userData?.id) return [];
      const response = await api.get(`/staff/${userData.id}/appointments`);
      let appointmentsData: Appointment[] = [];
      if (Array.isArray(response.data)) {
        appointmentsData = response.data.map((item: any) => {
          const basePrice = parseFloat(item.price) || 0;
          const additional = getAdditionalPrice(
            adjustmentMap,
            item.service_id,
            item.hair_length,
            item.hair_thickness
          );
          const adjustedPrice = basePrice + additional;

          return {
            id: item.id,
            service_id: item.service_id,
            customer_name: item.customer_name || 'Walk-in Customer',
            customer_phone: item.customer_phone || 'N/A',
            appointment_date: item.appointment_date,
            appointment_time: item.appointment_time || '--:--',
            status: item.status,
            service_name: item.service_name,
            duration_minutes: item.duration_minutes,
            price: adjustedPrice.toString(),
            notes: item.notes,
            transaction_id: item.transaction_id,
            billing_payment_type: item.billing_payment_type ?? null,
          };
        });
      }
      setStaffAppointments(appointmentsData);
      return appointmentsData;
    } catch (error) {
      return [];
    }
  };

  const fetchEmployeeCommissions = async () => {
    try {
      const response = await api.get('/employee/commission');
      let commissionsData: EmployeeCommission[] = [];
      if (Array.isArray(response.data)) {
        commissionsData = response.data.map((item: any) => ({
          id: item.id,
          employee_id: item.employee_id,
          commission_amount: parseFloat(item.commission_amount) || 0,
          created_at: item.created_at,
          updated_at: item.updated_at,
          employee: item.employee
        }));
      }
      setEmployeeCommissions(commissionsData);
      return commissionsData;
    } catch (error) {
      return [];
    }
  };

  const fetchRemittances = async () => {
    try {
      const response = await api.get('/remittance');
      let remittancesData: Remittance[] = [];
      if (Array.isArray(response.data)) {
        remittancesData = response.data.map((item: any) => ({
          id: item.id,
          business_date_id: item.business_date_id,
          user_id: item.user_id,
          remittance_amount: parseFloat(item.remittance_amount) || 0,
          created_at: item.created_at,
          updated_at: item.updated_at,
          business_schedule: item.business_schedule,
          user: item.user,
        }));
      }
      setRemittances(remittancesData);
      return remittancesData;
    } catch (error) {
      return [];
    }
  };

  const fetchWalkIns = async () => {
    try {
      const response = await api.get('/walk-in');
      let walkInsData: WalkIn[] = [];
      if (Array.isArray(response.data)) {
        walkInsData = response.data.map((item: any) => ({
          id: item.id,
          customer_name: item.customer_name,
          service_id: item.service_id,
          stylist_id: item.stylist_id,
          amount_paid: Number(item.amount_paid) || 0,
          is_finished: item.is_finished,
          created_at: item.created_at,
          updated_at: item.updated_at,
          services: item.services,
          user: item.user
        }));
      }
      setWalkIns(walkInsData);
      return walkInsData;
    } catch (error) {
      return [];
    }
  };

  const fetchLossDamages = async () => {
    try {
      const response = await api.get('/report');
      let lossDamagesData: LossDamage[] = [];
      if (Array.isArray(response.data)) {
        lossDamagesData = response.data.map((item: any) => ({
          id: item.id,
          date: item.date,
          incident_type: item.incident_type,
          category: item.category,
          amount: parseFloat(item.amount) || 0,
          description: item.description,
          staff_id: item.staff_id,
          inventory_id: item.inventory_id,
          transaction_id: item.transaction_id,
          status: item.status,
          created_at: item.created_at,
          updated_at: item.updated_at,
        }));
      }
      setLossDamages(lossDamagesData);
      return lossDamagesData;
    } catch (error) {
      return [];
    }
  };

  const submitRemittance = async (data: { business_date_id: number; user_id: number; remittance_amount: number }) => {
    try {
      const response = await api.post('/remittance/submit', {
        business_date_id: data.business_date_id,
        user_id: data.user_id,
        remittance_amount: data.remittance_amount
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  };

  const submitLossDamage = async (data: any) => {
    try {
      const response = await api.post('/report/submit', data);
      return response.data;
    } catch (error) {
      throw error;
    }
  };

  const fetchInventoryItems = async () => {
    try {
      const response = await api.get('/inventory');
      if (Array.isArray(response.data)) setInventoryItems(response.data);
    } catch (error) {
      // silently ignore
    }
  };

  const getUTCDateString = (date: Date): string => {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  };

  const getTodayDateStr = () => getUTCDateString(new Date());

  const getTodaySchedule = (): BusinessSchedule | null => {
    const todayStr = getTodayDateStr();
    return businessSchedules.find(s => s.business_date === todayStr) || null;
  };

  // ─────────────────────────────────────────────────────────────
  // ✅ Remittance gate calculations
  // ─────────────────────────────────────────────────────────────
  const currentMinutesOfDay = (): number => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  };

  const timeStrToMinutes = (t: string | null | undefined): number => {
    if (!t) return 0;
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  const todayScheduleForRemit = getTodaySchedule();
  const isPastClosingTime = todayScheduleForRemit
    ? currentMinutesOfDay() >= timeStrToMinutes(todayScheduleForRemit.close_time)
    : false;

  // ✅ Once per day check — already looked up in the remittances array from /remittance
  const alreadyRemittedToday = (() => {
    if (!user?.id || !todayScheduleForRemit) return false;
    return remittances.some(
      (r) => r.user_id === user.id && r.business_date_id === todayScheduleForRemit.id
    );
  })();

  // Keep `hasRemittedToday` in sync (used by the submit guard as well)
  useEffect(() => {
    setHasRemittedToday(alreadyRemittedToday);
  }, [alreadyRemittedToday]);

  // Tick once a minute so the "before close" state resolves automatically
  useEffect(() => {
    const id = setInterval(() => setNowTick(t => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // Manual re-check helper — recomputes `nowTick` on demand (refresh button, remit click)
  const refreshTimeGate = () => setNowTick(t => t + 1);

  // The button is enabled only when:
  //  - the day's schedule exists
  //  - it's past closing time
  //  - the staff hasn't already remitted today
  const canOpenRemitModal =
    !!todayScheduleForRemit &&
    isPastClosingTime &&
    !alreadyRemittedToday;

  const remitGateReason = (): string | null => {
    if (!todayScheduleForRemit) return 'No business schedule for today';
    if (!isPastClosingTime) return `Available after ${format12Hour(todayScheduleForRemit.close_time)}`;
    if (alreadyRemittedToday) return 'You already remitted today';
    return null;
  };

  // ✅ Earnings calculation — completed + no-show only (confirmed excluded) + completed walk-ins
  const getTodayEarnings = () => {
    const todayStr = getTodayDateStr();
    const currentStaffId = user?.id;

    const todayCompletedAppointments = groupedAppointments.filter(app => {
      const appointmentDate = app.appointment_date;
      const isCompleted = app.status === 'completed';
      return appointmentDate === todayStr && isCompleted;
    });

    const todayNoShowAppointments = groupedAppointments.filter(app => {
      const appointmentDate = app.appointment_date;
      const isNoShow = app.status === 'no-show';
      return appointmentDate === todayStr && isNoShow;
    });

    const todayCompletedWalkIns = walkIns.filter((walkIn: WalkIn) => {
      const walkInDate = walkIn.created_at ? walkIn.created_at.split('T')[0] : '';
      const isFinished = walkIn.is_finished === 1;
      return walkInDate === todayStr && walkIn.stylist_id === currentStaffId && isFinished;
    });

    const completedEarnings = todayCompletedAppointments.reduce(
      (sum, app) => sum + (parseFloat(app.price) || 0),
      0
    );

    const noShowEarnings = todayNoShowAppointments.reduce((sum, app) => {
      const price = parseFloat(app.price) || 0;
      const paymentType = (app.billing_payment_type || '').toLowerCase();

      if (paymentType === 'downpayment') return sum + price * 0.5;
      if (paymentType === 'remaining') return sum + price;
      return sum + price * 0.5;
    }, 0);

    const walkInEarnings = todayCompletedWalkIns.reduce(
      (sum, walkIn) => sum + (parseFloat(walkIn.services?.price || '0')),
      0
    );

    const appointmentEarnings = completedEarnings + noShowEarnings;
    const totalEarnings = appointmentEarnings + walkInEarnings;

    const staffCommission = employeeCommissions.find(c => c.employee_id === user?.id);
    const commissionRate = staffCommission ? staffCommission.commission_amount : 0;

    const commissionEarnings = totalEarnings * commissionRate;
    const profit = totalEarnings - commissionEarnings;

    return {
      totalEarnings, commissionRate, commissionEarnings, profit,
      appointmentEarnings, walkInEarnings,
      appointmentCount: todayCompletedAppointments.length + todayNoShowAppointments.length,
      walkInCount: todayCompletedWalkIns.length,
      totalCount:
        todayCompletedAppointments.length +
        todayNoShowAppointments.length +
        todayCompletedWalkIns.length,
      completedCount: todayCompletedAppointments.length,
      noShowCount: todayNoShowAppointments.length,
    };
  };

  // Keep the Remit page's amount in sync with fresh data while it's open
  useEffect(() => {
    if (!showRemitPage) return;
    const e = getTodayEarnings();
    setTotalProfit(e.profit);
    setRemitAmount(e.profit);
  }, [showRemitPage, staffAppointments, walkIns, employeeCommissions]);

  const loadRemittanceData = async () => {
    setIsLoadingRemit(true);
    try {
      await Promise.all([fetchStaffAppointments(), fetchWalkIns(), fetchEmployeeCommissions(), fetchRemittances()]);
      const earnings = getTodayEarnings();
      setTotalProfit(earnings.profit);
      setRemitAmount(earnings.profit);
      return earnings;
    } catch (error) {
      throw error;
    } finally {
      setIsLoadingRemit(false);
    }
  };

  const handleOpenRemitModal = async () => {
    refreshTimeGate();

    // Refuse if the day's schedule is missing
    if (!todayScheduleForRemit) {
      Alert.alert('No Schedule', 'No business schedule found for today.');
      return;
    }
    // Refuse before closing time
    if (!isPastClosingTime) {
      Alert.alert(
        'Not Yet Available',
        `Remittance opens after closing time (${format12Hour(todayScheduleForRemit.close_time)}).`
      );
      return;
    }
    // Refuse if already remitted today (double-check with fresh data first)
    try {
      const fresh = await fetchRemittances();
      const alreadyThere = fresh.some(
        (r: Remittance) => r.user_id === user?.id && r.business_date_id === todayScheduleForRemit.id
      );
      if (alreadyThere) {
        setHasRemittedToday(true);
        Alert.alert('Already Remitted', 'You have already submitted your remittance for today.');
        return;
      }
    } catch {
      // If the refresh fails, fall back to the cached flag
      if (alreadyRemittedToday) {
        Alert.alert('Already Remitted', 'You have already submitted your remittance for today.');
        return;
      }
    }

    try {
      await loadRemittanceData();
      setShowRemitPage(true);
    } catch (error) {
      Alert.alert("Error", "Failed to load remittance data. Please try again.");
    }
  };

  const handleSubmitRemittance = async () => {
    if (remitAmount <= 0) {
      Alert.alert('Invalid Amount', 'Remittance amount must be greater than 0');
      return;
    }
    if (!user?.id) {
      Alert.alert('Error', 'Unable to determine your account. Please log in again.');
      return;
    }
    const todayStr = getTodayDateStr();
    const schedule = businessSchedules.find(s => s.business_date === todayStr);
    if (!schedule) {
      Alert.alert('No Schedule', 'No business schedule found for today');
      return;
    }
    // ✅ Final guard — block a second submission even if the UI state slipped
    if (hasRemittedToday) {
      Alert.alert('Already Remitted', 'You have already submitted your remittance for today.');
      setShowRemitPage(false);
      return;
    }
    // ✅ Block submission before closing time too
    if (!isPastClosingTime) {
      Alert.alert(
        'Not Yet Available',
        `Remittance opens after closing time (${format12Hour(schedule.close_time)}).`
      );
      return;
    }

    setIsSubmittingRemit(true);
    try {
      await submitRemittance({
        business_date_id: schedule.id,
        user_id: user.id,
        remittance_amount: remitAmount
      });
      Alert.alert('Success', 'Remittance submitted successfully!');
      setHasRemittedToday(true);
      setShowRemitPage(false);
      await Promise.all([fetchStaffAppointments(), fetchEmployeeCommissions(), fetchRemittances(), fetchWalkIns()]);
    } catch (error: any) {
      Alert.alert('Error', error.response?.data?.message || 'Failed to submit remittance');
    } finally {
      setIsSubmittingRemit(false);
    }
  };

  const handleSubmitReport = async () => {
    if (!reportFormData.incident_type) { Alert.alert('Validation Error', 'Please select an incident type'); return; }
    if (!reportFormData.category) { Alert.alert('Validation Error', 'Please select a category'); return; }
    if (!reportFormData.amount || parseFloat(reportFormData.amount) <= 0) { Alert.alert('Validation Error', 'Please enter a valid amount'); return; }
    if (!reportFormData.description) { Alert.alert('Validation Error', 'Please enter a description'); return; }

    setIsSubmittingReport(true);
    try {
      const today = new Date();
      const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      await submitLossDamage({
        date: dateStr,
        incident_type: reportFormData.incident_type,
        category: reportFormData.category,
        amount: parseFloat(reportFormData.amount),
        description: reportFormData.description,
        staff_id: user?.id || 0,
        inventory_id: reportFormData.inventory_id ? parseInt(reportFormData.inventory_id) : null,
        transaction_id: reportFormData.transaction_id ? parseInt(reportFormData.transaction_id) : null,
        status: 'reported'
      });
      Alert.alert('Success', 'Report submitted successfully!');
      setShowReportModal(false);
      setReportAppointment(null);
      setReportFormData({ incident_type: '', category: '', amount: '', description: '', inventory_id: '', transaction_id: '' });
      await fetchLossDamages();
    } catch (error: any) {
      Alert.alert('Error', error.response?.data?.message || 'Failed to submit report');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const todayAppointments = groupedAppointments.filter(app => {
    const today = getUTCDateString(new Date());
    if (app.appointment_date !== today) return false;

    return app.status === 'confirmed';
  });

  const staffCommissionRecord = employeeCommissions.find(c => c.employee_id === user?.id);
  const staffCommissionRate = staffCommissionRecord ? parseFloat(String(staffCommissionRecord.commission_amount)) || 0 : 0;

  const completedRevenue = (() => {
    const appointmentRevenue = groupedAppointments.reduce((sum, app) => {
      if (app.status === 'completed') {
        return sum + parseFloat(app.price || '0');
      }
      if (app.status === 'no-show') {
        const price = parseFloat(app.price || '0');
        const paymentType = (app.billing_payment_type || '').toLowerCase();
        if (paymentType === 'downpayment') return sum + price * 0.5;
        if (paymentType === 'remaining') return sum + price;
        return sum + price * 0.5;
      }
      return sum;
    }, 0);

    const walkInRevenue = walkIns.reduce((sum, walkIn) => {
      if (walkIn.stylist_id !== user?.id) return sum;
      if (walkIn.is_finished !== 1) return sum;
      const amountPaid = Number(walkIn.amount_paid) || 0;
      const servicePrice = parseFloat(walkIn.services?.price || '0') || 0;
      return sum + (amountPaid > 0 ? amountPaid : servicePrice);
    }, 0);

    return appointmentRevenue + walkInRevenue;
  })();

  const completedEarnings = completedRevenue * staffCommissionRate;

  const staffName = user ? `${user.first_name} ${user.last_name}` : 'Staff';

  // ✅ Itemized earnings lines for the Earnings Breakdown page (matches completedRevenue)
  const getEarningsBreakdown = (): EarningLine[] => {
    const lines: EarningLine[] = [];

    groupedAppointments.forEach((app) => {
      if (app.status === 'completed') {
        lines.push({
          key: `appt-${app.id}`,
          type: 'completed',
          title: app.service_name,
          subtitle: app.customer_name,
          date: app.appointment_date,
          revenue: parseFloat(app.price || '0') || 0,
        });
      } else if (app.status === 'no-show') {
        lines.push({
          key: `appt-${app.id}`,
          type: 'no-show',
          title: app.service_name,
          subtitle: app.customer_name,
          date: app.appointment_date,
          revenue: getNoShowAmount(app),
        });
      }
    });

    walkIns.forEach((w) => {
      if (w.stylist_id !== user?.id || w.is_finished !== 1) return;
      const amountPaid = Number(w.amount_paid) || 0;
      const servicePrice = parseFloat(w.services?.price || '0') || 0;
      lines.push({
        key: `walkin-${w.id}`,
        type: 'walk-in',
        title: w.services?.service_name || 'Walk-in Service',
        subtitle: w.customer_name || 'Walk-in Customer',
        date: w.created_at ? w.created_at.split('T')[0] : '',
        revenue: amountPaid > 0 ? amountPaid : servicePrice,
      });
    });

    return lines.sort((a, b) => b.date.localeCompare(a.date));
  };

  // Switch tabs and close any open sub-pages
  const goToTab = (tab: 'home' | 'appointments' | 'walkin' | 'settings' | 'profile') => {
    setShowReportPage(false);
    setShowRemitPage(false);
    setShowEarningsPage(false);
    setActiveTab(tab);
  };

  const formatTime = (time: string) => {
    if (!time) return '--:--';
    const [hours, minutes] = time.split(':');
    const hour = parseInt(hours);
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const displayHour = hour % 12 || 12;
    return `${displayHour}:${minutes} ${ampm}`;
  };

  const fetchBusinessSchedules = async () => {
    try {
      const response = await api.get('/daysched');
      if (Array.isArray(response.data)) setBusinessSchedules(response.data);
    } catch (error) {
      // silently ignore
    }
  };

  const fetchStaffAssignments = async () => {
    try {
      const response = await api.get('/assign');
      if (Array.isArray(response.data)) setStaffAssignments(response.data);
    } catch (error) {
      // silently ignore
    }
  };

  // ── Schedule helpers ──
  const getScheduleForDate = (dateStr: string): BusinessSchedule | null =>
    businessSchedules.find(schedule => schedule.business_date === dateStr) || null;

  const isStaffAssignedToSchedule = (businessDateId: number): boolean =>
    staffAssignments.some(a => a.business_date_id === businessDateId && a.staff_id === user?.id);

  const getAssignmentForSchedule = (businessDateId: number): StaffAssignment | null =>
    staffAssignments.find(a => a.business_date_id === businessDateId && a.staff_id === user?.id) || null;

  const getDaysInMonth = (date: Date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(Date.UTC(year, month, 1));
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const startingDayOfWeek = firstDay.getUTCDay();
    const days: (Date | null)[] = [];
    for (let i = 0; i < startingDayOfWeek; i++) days.push(null);
    for (let i = 1; i <= daysInMonth; i++) days.push(new Date(Date.UTC(year, month, i)));
    return days;
  };

  const changeMonth = (increment: number) => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + increment, 1));
  };

  const formatFullDate = (dateString: string) => {
    if (!dateString) return '';
    const [year, month, day] = dateString.split('-');
    return new Date(Date.UTC(parseInt(year), parseInt(month) - 1, parseInt(day))).toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
  };

  const getLocalDateStr = (date: Date): string =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

  const getUpcomingAssignedDays = () => {
    const todayStr = getLocalDateStr(new Date());

    return staffAssignments
      .filter((a) => a.staff_id === user?.id)
      .map((a) => {
        const schedule =
          a.business_schedules ?? businessSchedules.find((s) => s.id === a.business_date_id) ?? null;
        return { assignment: a, schedule, dateStr: (schedule?.business_date || '').slice(0, 10) };
      })
      .filter((item) => item.dateStr !== '' && item.dateStr >= todayStr)
      .sort((x, y) => x.dateStr.localeCompare(y.dateStr));
  };

  const getScheduleStatus = (date: Date): { status: 'open' | 'closed' | 'no_schedule'; schedule: BusinessSchedule | null; isAssigned: boolean } => {
    const dateStr = getUTCDateString(date);
    const schedule = getScheduleForDate(dateStr);
    if (!schedule) return { status: 'no_schedule', schedule: null, isAssigned: false };
    if (schedule.is_open !== 1) return { status: 'closed', schedule, isAssigned: false };
    const isAssigned = isStaffAssignedToSchedule(schedule.id);
    return { status: 'open', schedule, isAssigned };
  };

  const handleScheduleClick = (date: Date) => {
    const today = new Date();
    const dateUTC = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const todayUTC = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
    if (dateUTC < todayUTC) {
      Alert.alert("Past Date", "Cannot interact with past dates.");
      return;
    }
    const scheduleStatus = getScheduleStatus(date);
    if (scheduleStatus.status === 'no_schedule') {
      Alert.alert("No Schedule", "No business schedule set for this date.");
      return;
    }
    if (scheduleStatus.status === 'closed') {
      Alert.alert("Salon Closed", "The salon is closed on this date.");
      return;
    }
    if (scheduleStatus.status === 'open' && scheduleStatus.schedule) {
      setSelectedSchedule(scheduleStatus.schedule);
      setShowScheduleOptionsModal(true);
    }
  };

  useEffect(() => {
    if (user?.id) {
      (async () => {
        await fetchPriceAdjustments();
        await Promise.all([
          fetchUserData(),
          fetchStaffAppointments(),
          fetchBusinessSchedules(),
          fetchStaffAssignments(),
          fetchEmployeeCommissions(),
          fetchRemittances(),
          fetchInventoryItems(),
          fetchLossDamages(),
          fetchWalkIns(),
        ]);
      })();
    }
  }, [user?.id]);

  useEffect(() => {
    if (adjustmentMap.size > 0 && user?.id) {
      fetchStaffAppointments();
    }
  }, [adjustmentMap]);

  useEffect(() => {
    if (user?.profile_image && user.profile_image !== profileImage) {
      setProfileImage(user.profile_image);
    }
  }, [user?.profile_image]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/user');
        if (!cancelled && res.data?.profile_image) {
          setProfileImage(res.data.profile_image);
        }
      } catch (e) {
        // silently ignore
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    refreshTimeGate();
    await fetchPriceAdjustments();
    await Promise.all([
      fetchUserData(),
      fetchStaffAppointments(),
      fetchBusinessSchedules(),
      fetchStaffAssignments(),
      fetchEmployeeCommissions(),
      fetchRemittances(),
      fetchInventoryItems(),
      fetchLossDamages(),
      fetchWalkIns()
    ]);
    setRefreshing(false);
  }, []);

  const handleLogout = async () => {
    try {
      await logout();
      router.replace("/");
    } catch (error) {
      router.replace("/");
    }
  };

  const handleProfileImageUpdated = (newPath: string) => {
    setProfileImage(newPath);
  };

  const ReportModal = React.memo(() => {
    const [localReportFormData, setLocalReportFormData] = useState(reportFormData);
    const [localIsSubmitting, setLocalIsSubmitting] = useState(isSubmittingReport);

    useEffect(() => { setLocalReportFormData(reportFormData); }, [reportFormData]);
    useEffect(() => { setLocalIsSubmitting(isSubmittingReport); }, [isSubmittingReport]);

    const handleInputChange = (field: string, value: string) => {
      setLocalReportFormData(prev => ({ ...prev, [field]: value }));
      setReportFormData(prev => ({ ...prev, [field]: value }));
    };

    const handleSubmit = async () => {
      if (!localReportFormData.incident_type) { Alert.alert('Validation Error', 'Please select an incident type'); return; }
      if (!localReportFormData.category) { Alert.alert('Validation Error', 'Please select a category'); return; }
      if (!localReportFormData.amount || parseFloat(localReportFormData.amount) <= 0) { Alert.alert('Validation Error', 'Please enter a valid amount'); return; }
      if (!localReportFormData.description) { Alert.alert('Validation Error', 'Please enter a description'); return; }
      await handleSubmitReport();
    };

    return (
      <Modal
        animationType="slide"
        transparent={true}
        visible={showReportModal}
        onRequestClose={() => {
          setShowReportModal(false);
          setReportAppointment(null);
          setReportFormData({ incident_type: '', category: '', amount: '', description: '', inventory_id: '', transaction_id: '' });
        }}
      >
        <View className="flex-1 justify-center items-center bg-black/50">
          <View className="bg-white rounded-2xl w-full max-w-md mx-4 overflow-hidden">
            <View className="bg-red-600 px-6 py-4 flex-row justify-between items-center">
              <Text className="text-xl font-bold text-white">Report Incident</Text>
              <TouchableOpacity onPress={() => {
                setShowReportModal(false);
                setReportAppointment(null);
                setReportFormData({ incident_type: '', category: '', amount: '', description: '', inventory_id: '', transaction_id: '' });
              }}>
                <Ionicons name="close" size={24} color="white" />
              </TouchableOpacity>
            </View>

            <ScrollView className="p-6">
              {reportAppointment && (
                <View className="mb-4 p-3 bg-gray-50 rounded-xl">
                  <Text className="text-gray-500 text-sm">Appointment Details</Text>
                  <Text className="text-gray-800 font-semibold">{reportAppointment.service_name}</Text>
                  <Text className="text-gray-500 text-xs">
                    {reportAppointment.customer_name} • {formatTime(reportAppointment.appointment_time)}
                  </Text>
                  <Text className="text-gray-500 text-xs">Transaction ID: {reportAppointment.transaction_id}</Text>
                </View>
              )}

              <View className="mb-4">
                <Text className="text-gray-700 font-semibold mb-2">Incident Type *</Text>
                <View className="flex-row flex-wrap gap-2">
                  {['damage', 'inventory_loss', 'theft'].map((type) => (
                    <TouchableOpacity
                      key={type}
                      onPress={() => handleInputChange('incident_type', type)}
                      className={`px-4 py-2 rounded-full ${localReportFormData.incident_type === type ? 'bg-red-600' : 'bg-gray-200'}`}
                    >
                      <Text className={`capitalize ${localReportFormData.incident_type === type ? 'text-white' : 'text-gray-700'}`}>
                        {type === 'inventory_loss' ? 'Inventory Loss' : type}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View className="mb-4">
                <Text className="text-gray-700 font-semibold mb-2">Category *</Text>
                <View className="flex-row flex-wrap gap-2">
                  {['product', 'service', 'other'].map((cat) => (
                    <TouchableOpacity
                      key={cat}
                      onPress={() => handleInputChange('category', cat)}
                      className={`px-4 py-2 rounded-full ${localReportFormData.category === cat ? 'bg-red-600' : 'bg-gray-200'}`}
                    >
                      <Text className={`capitalize ${localReportFormData.category === cat ? 'text-white' : 'text-gray-700'}`}>
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View className="mb-4">
                <Text className="text-gray-700 font-semibold mb-2">Amount *</Text>
                <View className="flex-row items-center bg-gray-50 rounded-xl px-4 py-2 border border-gray-200">
                  <Text className="text-gray-800 font-bold text-lg mr-2">₱</Text>
                  <TextInput
                    value={localReportFormData.amount}
                    onChangeText={(text) => handleInputChange('amount', text)}
                    placeholder="0.00"
                    keyboardType="numeric"
                    className="flex-1 text-lg text-gray-800"
                  />
                </View>
              </View>

              <View className="mb-4">
                <Text className="text-gray-700 font-semibold mb-2">Inventory Item (Optional)</Text>
                <View className="flex-row items-center bg-gray-50 rounded-xl px-4 py-2 border border-gray-200">
                  <Ionicons name="cube-outline" size={20} color="#9ca3af" />
                  <TextInput
                    value={localReportFormData.inventory_id}
                    onChangeText={(text) => handleInputChange('inventory_id', text)}
                    placeholder="Enter inventory ID (optional)"
                    keyboardType="numeric"
                    className="flex-1 ml-2 text-gray-800"
                  />
                </View>
                {inventoryItems.length > 0 && (
                  <View className="mt-2">
                    <Text className="text-gray-500 text-xs">Available Inventory Items:</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-1">
                      {inventoryItems.slice(0, 5).map((item) => (
                        <TouchableOpacity
                          key={item.id}
                          onPress={() => handleInputChange('inventory_id', item.id.toString())}
                          className="bg-gray-100 rounded-full px-3 py-1 mr-2"
                        >
                          <Text className="text-xs text-gray-600">
                            #{item.id} - {item.products?.product_name || 'Item'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}
              </View>

              <View className="mb-4">
                <Text className="text-gray-700 font-semibold mb-2">Description *</Text>
                <TextInput
                  value={localReportFormData.description}
                  onChangeText={(text) => handleInputChange('description', text)}
                  placeholder="Describe the incident in detail..."
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                  className="border border-gray-200 rounded-xl p-3 text-gray-700 min-h-[100px]"
                />
              </View>

              <TouchableOpacity
                onPress={handleSubmit}
                disabled={localIsSubmitting}
                className="py-3 rounded-xl mt-2"
                style={{ backgroundColor: localIsSubmitting ? '#f87171' : '#dc2626' }}
              >
                <Text className="text-white text-center font-semibold">
                  {localIsSubmitting ? 'Submitting...' : 'Submit Report'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    );
  });

  const ScheduleOptionsModal = () => {
    if (!selectedSchedule) return null;
    const isAssigned = isStaffAssignedToSchedule(selectedSchedule.id);

    return (
      <Modal
        animationType="slide"
        transparent={true}
        visible={showScheduleOptionsModal}
        onRequestClose={() => { setShowScheduleOptionsModal(false); setSelectedSchedule(null); }}
      >
        <View className="flex-1 justify-center items-center bg-black/50">
          <View className="bg-white rounded-2xl w-full max-w-md mx-4 overflow-hidden">
            <View className="bg-pink-600 px-6 py-4 flex-row justify-between items-center">
              <Text className="text-xl font-bold text-white">Schedule Details</Text>
              <TouchableOpacity onPress={() => { setShowScheduleOptionsModal(false); setSelectedSchedule(null); }}>
                <Ionicons name="close" size={24} color="white" />
              </TouchableOpacity>
            </View>

            <View className="p-6">
              <View className="mb-4">
                <Text className="text-gray-500 text-sm">Date</Text>
                <Text className="text-gray-800 font-semibold text-lg">
                  {formatFullDate(selectedSchedule.business_date)}
                </Text>
              </View>

              <View className="mb-4">
                <Text className="text-gray-500 text-sm">Business Hours</Text>
                <Text className="text-gray-800 font-semibold">
                  {format12Hour(selectedSchedule.open_time)} - {format12Hour(selectedSchedule.close_time)}
                </Text>
              </View>

              {isAssigned && (
                <View className="mb-4 p-3 bg-green-50 rounded-xl">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="checkmark-circle" size={20} color="#10b981" />
                    <Text className="text-green-700 font-semibold">You are assigned to this schedule</Text>
                  </View>
                </View>
              )}

              {!isAssigned && (
                <View className="mb-4 p-3 bg-gray-50 rounded-xl">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="information-circle" size={20} color="#6b7280" />
                    <Text className="text-gray-600 text-sm">You are not assigned to this schedule</Text>
                  </View>
                </View>
              )}

              <TouchableOpacity
                onPress={() => { setShowScheduleOptionsModal(false); setSelectedSchedule(null); }}
                className="bg-pink-600 py-3 rounded-xl mt-2"
              >
                <Text className="text-white text-center font-semibold">Close</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );
  };

  const renderContent = () => {
    if (showRemitPage) {
      const todayStr = getTodayDateStr();
      const earnings = getTodayEarnings();
      return (
        <RemitProfitPage
          onBack={() => setShowRemitPage(false)}
          onSubmit={handleSubmitRemittance}
          staffName={staffName}
          earnings={earnings}
          totalProfit={totalProfit}
          remitAmount={remitAmount}
          onRemitAmountChange={setRemitAmount}
          isSubmitting={isSubmittingRemit}
          completedAppointments={groupedAppointments.filter(
            (a) => a.appointment_date === todayStr && a.status === 'completed'
          )}
          completedWalkIns={walkIns.filter((w) => {
            const d = w.created_at ? w.created_at.split('T')[0] : '';
            return d === todayStr && w.stylist_id === user?.id && w.is_finished === 1;
          })}
          formatTime={formatTime}
        />
      );
    }

    if (showEarningsPage) {
      return (
        <EarningsBreakdownPage
          onBack={() => setShowEarningsPage(false)}
          lines={getEarningsBreakdown()}
          commissionRate={staffCommissionRate}
          todayStr={getTodayDateStr()}
        />
      );
    }

    if (showReportPage) {
      return (
        <IncidentReportPage
          onBack={() => setShowReportPage(false)}
          userId={user?.id || 0}
          onSuccess={() => { fetchLossDamages(); }}
        />
      );
    }

    if (activeTab === 'profile') {
      return (
        <ProfilePage
          onBack={() => setActiveTab('settings')}
          userId={user?.id || 0}
          userData={userData || user}
          onProfileImageUpdated={(newPath) => {
            handleProfileImageUpdated(newPath);
            fetchUserData();
          }}
        />
      );
    }

    switch(activeTab) {
      case 'home':
        return (
          <ScrollView
            showsVerticalScrollIndicator={false}
            className="flex-1"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#ec4899']} />}
          >
            <View className="bg-pink-500 px-5 pb-8" style={{ paddingTop: insets.top + 12, borderBottomLeftRadius: 30, borderBottomRightRadius: 30 }}>
              <View className="flex-row justify-between items-center">
                <View>
                  <Text className="text-white text-2xl font-semibold">Hello, {staffName.split(' ')[0]}! 👋</Text>
                  <Text className="text-white opacity-90 mt-1">You have {todayAppointments.length} confirmed appointment(s) today</Text>
                </View>
                <NotificationBell userId={user?.id} />
              </View>
            </View>

            <View className="flex-row justify-between px-4 mt-6" style={{ marginTop: -25 }}>
              <View className="bg-white rounded-2xl p-5 w-[48%] shadow-lg">
                <View className="flex-row justify-between items-center">
                  <Text className="text-gray-500 text-sm font-medium">Today</Text>
                  <View className="bg-pink-100 p-2 rounded-full">
                    <Ionicons name="calendar" size={18} color="#ec4899" />
                  </View>
                </View>
                <Text className="text-pink-500 text-3xl font-bold mt-3">{todayAppointments.length}</Text>
                <Text className="text-gray-400 text-xs mt-1">Confirmed Appointments</Text>
              </View>

              <View className="bg-white rounded-2xl p-5 w-[48%] shadow-lg">
                <View className="flex-row justify-between items-center">
                  <Text className="text-gray-500 text-sm font-medium">Today's Earnings</Text>
                  <View className="bg-green-100 p-2 rounded-full">
                    <Ionicons name="cash-outline" size={18} color="#10b981" />
                  </View>
                </View>
                <Text className="text-green-600 text-3xl font-bold mt-3">₱{getTodayEarnings().commissionEarnings.toLocaleString()}</Text>
                <Text className="text-gray-400 text-xs mt-1">Commission Earnings</Text>
              </View>
            </View>

            <View className="px-5 mt-4">
              <TouchableOpacity
                onPress={handleOpenRemitModal}
                disabled={isLoadingRemit || !canOpenRemitModal}
                className="w-full py-4 rounded-2xl"
                style={{
                  backgroundColor: !canOpenRemitModal ? '#d1d5db' : '#ec4899',
                  shadowColor: !canOpenRemitModal ? 'transparent' : '#ec4899',
                  shadowOffset: { width: 0, height: 4 },
                  shadowOpacity: !canOpenRemitModal ? 0 : 0.3,
                  shadowRadius: 8,
                  elevation: !canOpenRemitModal ? 0 : 6,
                }}
              >
                <View className="flex-row items-center justify-center gap-3">
                  {isLoadingRemit ? (
                    <>
                      <ActivityIndicator size="small" color="white" />
                      <Text className="text-white font-bold text-lg">Loading...</Text>
                    </>
                  ) : (
                    <>
                      <Ionicons
                        name={alreadyRemittedToday ? 'checkmark-done-circle-outline' : 'cash-outline'}
                        size={24}
                        color="white"
                      />
                      <Text className="text-white font-bold text-lg">
                        {alreadyRemittedToday ? 'Already Remitted Today' : 'Remit Profit'}
                      </Text>
                      {!alreadyRemittedToday && <Ionicons name="arrow-forward-circle-outline" size={24} color="white" />}
                    </>
                  )}
                </View>
              </TouchableOpacity>

              {/* Reason the button is disabled (if any) */}
              {(() => {
                const reason = remitGateReason();
                if (!reason) return null;
                return (
                  <Text className="text-gray-400 text-xs text-center mt-2">{reason}</Text>
                );
              })()}
            </View>

            <View className="px-5 mt-6">
              <View className="flex-row justify-between items-center mb-4">
                <Text className="text-xl font-bold text-gray-800">Today's Confirmed Appointments</Text>
                <TouchableOpacity onPress={() => setActiveTab('appointments')}>
                  <Text className="text-pink-500 font-semibold">View All</Text>
                </TouchableOpacity>
              </View>

              {todayAppointments.length === 0 ? (
                <View className="bg-white rounded-2xl p-8 items-center">
                  <Ionicons name="calendar-outline" size={50} color="#d1d5db" />
                  <Text className="text-gray-400 mt-3 text-center">No confirmed appointments today</Text>
                </View>
              ) : (
                todayAppointments.slice(0, 3).map((app) => (
                  <View key={app.id} className="bg-white rounded-2xl p-4 mb-4 shadow-sm border border-gray-100">
                    <View className="flex-row justify-between items-start mb-3">
                      <View className="flex-1">
                        <View className="flex-row items-center mb-2">
                          <View className="bg-pink-100 p-2 rounded-full mr-3">
                            <Ionicons name="person-outline" size={20} color="#ec4899" />
                          </View>
                          <View>
                            <Text className="text-gray-800 font-bold text-lg">
                              {app.customer_name !== 'Walk-in Customer' ? app.customer_name : 'Customer #' + (app.id || '?')}
                            </Text>
                            {app.customer_phone !== 'N/A' && app.customer_phone && (
                              <Text className="text-gray-500 text-xs">{app.customer_phone}</Text>
                            )}
                          </View>
                        </View>

                        <View className="flex-row items-center mt-1">
                          <Ionicons name="time-outline" size={14} color="#9ca3af" />
                          <Text className="text-gray-600 text-sm ml-1">{formatTime(app.appointment_time)}</Text>
                          <Text className="text-gray-400 text-sm mx-2">•</Text>
                          <Ionicons name="cut-outline" size={14} color="#9ca3af" />
                          <Text className="text-gray-600 text-sm ml-1">{app.service_name}</Text>
                        </View>

                        <View className="flex-row items-center mt-1">
                          <Ionicons name="hourglass-outline" size={14} color="#9ca3af" />
                          <Text className="text-gray-500 text-xs ml-1">{app.duration_minutes} mins</Text>
                        </View>
                      </View>

                      <View className="px-3 py-1.5 rounded-full bg-green-100">
                        <Text className="text-xs font-semibold text-green-700">
                          CONFIRMED
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row justify-between items-center mt-2 pt-2 border-t border-gray-100">
                      <Text className="text-pink-500 font-bold text-lg">₱{parseFloat(app.price).toLocaleString()}</Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            <View className="px-5 mt-4 mb-6">
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => setShowEarningsPage(true)}
                className="rounded-2xl p-5"
                style={{ backgroundColor: '#ec4899' }}
              >
                <View className="flex-row justify-between items-start">
                  <View className="flex-1">
                    <Text className="text-white opacity-90 text-sm">My Total Earnings</Text>
                    <Text className="text-white text-4xl font-bold mt-2">₱{completedEarnings.toLocaleString()}</Text>
                    <Text className="text-white opacity-75 text-xs mt-2">
                      {staffCommissionRate > 0
                        ? `${(staffCommissionRate * 100).toFixed(0)}% commission from completed & no-show services and finished walk-ins`
                        : 'No commission rate set'}
                    </Text>
                    {staffCommissionRate > 0 && (
                      <Text className="text-white opacity-75 text-[10px] mt-1">
                        Based on ₱{completedRevenue.toLocaleString()} counted revenue
                      </Text>
                    )}
                  </View>
                  <View className="bg-white/20 p-3 rounded-full">
                    <Ionicons name="trophy-outline" size={28} color="white" />
                  </View>
                </View>

                <View className="flex-row items-center justify-between mt-4 pt-3 border-t border-white/30">
                  <Text className="text-white font-semibold text-sm">View earnings breakdown</Text>
                  <Ionicons name="chevron-forward" size={18} color="white" />
                </View>
              </TouchableOpacity>
            </View>

            <View className="px-5 mb-6">
              <Text className="text-xl font-bold text-gray-800 mb-3">Work Schedule</Text>

              <View className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                <View className="px-4 py-3 border-b border-gray-100 flex items-center justify-between flex-row">
                  <View className="flex-row items-center gap-3">
                    <TouchableOpacity onPress={() => changeMonth(-1)} className="p-1.5">
                      <Ionicons name="chevron-back" size={20} color="#ec4899" />
                    </TouchableOpacity>
                    <Text className="text-base font-semibold text-gray-800">
                      {monthNames[currentMonth.getMonth()]} {currentMonth.getFullYear()}
                    </Text>
                    <TouchableOpacity onPress={() => changeMonth(1)} className="p-1.5">
                      <Ionicons name="chevron-forward" size={20} color="#ec4899" />
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity onPress={() => setCurrentMonth(new Date())} className="px-2 py-1 bg-pink-50 rounded-lg">
                    <Text className="text-xs text-pink-600">Today</Text>
                  </TouchableOpacity>
                </View>

                <View className="p-4">
                  <View className="flex-row mb-2">
                    {weekDays.map((day, index) => (
                      <View key={index} className="flex-1 items-center py-2">
                        <Text className="text-gray-500 text-xs font-medium">{day}</Text>
                      </View>
                    ))}
                  </View>

                  <View className="flex-row flex-wrap">
                    {getDaysInMonth(currentMonth).map((date, index) => {
                      if (!date) {
                        return <View key={`empty-${index}`} className="w-[14.28%] aspect-square p-1" />;
                      }

                      const dateUTC = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
                      const todayUTC = new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()));
                      const isTodayDate = dateUTC.getTime() === todayUTC.getTime();
                      const isPast = dateUTC < todayUTC;
                      const scheduleStatus = getScheduleStatus(date);

                      let cellBgColor = 'bg-gray-50';
                      let indicatorColor: string | null = null;
                      let indicatorText: string | null = null;
                      const dayNumber = date.getUTCDate();

                      if (!isPast) {
                        if (scheduleStatus.status === 'open') {
                          cellBgColor = 'bg-green-50';
                          indicatorColor = 'bg-green-500';
                          if (scheduleStatus.isAssigned) indicatorText = '✓';
                        } else if (scheduleStatus.status === 'closed') {
                          cellBgColor = 'bg-red-50';
                          indicatorColor = 'bg-red-500';
                        } else {
                          cellBgColor = 'bg-gray-100';
                          indicatorColor = 'bg-gray-400';
                        }
                      } else {
                        cellBgColor = 'bg-gray-100';
                      }

                      return (
                        <TouchableOpacity
                          key={date.toISOString()}
                          className={`w-[14.28%] aspect-square p-1 ${isPast ? 'opacity-40' : ''}`}
                          onPress={() => !isPast && handleScheduleClick(date)}
                          disabled={isPast || scheduleStatus.status === 'closed' || scheduleStatus.status === 'no_schedule'}
                        >
                          <View className={`flex-1 items-center justify-center rounded-full ${cellBgColor}`}>
                            <Text
                              className={`text-sm ${
                                isTodayDate
                                  ? 'text-pink-600 font-bold'
                                  : isPast
                                  ? 'text-gray-400'
                                  : scheduleStatus.status === 'open'
                                  ? 'text-green-700'
                                  : scheduleStatus.status === 'closed'
                                  ? 'text-red-700'
                                  : 'text-gray-500'
                              }`}
                            >
                              {dayNumber}
                            </Text>
                            {indicatorColor && (
                              <View className={`w-1.5 h-1.5 rounded-full ${indicatorColor} mt-0.5`} />
                            )}
                            {indicatorText && (
                              <Text className="text-green-600 text-xs mt-0.5 font-bold">{indicatorText}</Text>
                            )}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>

              <View className="flex-row justify-around mt-3 mb-4 pb-3 border-b border-gray-100 flex-wrap gap-2">
                <View className="flex-row items-center gap-1">
                  <View className="w-3 h-3 rounded-full bg-green-500" />
                  <Text className="text-xs text-gray-600">Open</Text>
                </View>
                <View className="flex-row items-center gap-1">
                  <View className="w-3 h-3 rounded-full bg-green-500" />
                  <Text className="text-xs text-green-600 font-bold">✓</Text>
                  <Text className="text-xs text-gray-600">You're assigned</Text>
                </View>
                <View className="flex-row items-center gap-1">
                  <View className="w-3 h-3 rounded-full bg-red-500" />
                  <Text className="text-xs text-gray-600">Closed</Text>
                </View>
                <View className="flex-row items-center gap-1">
                  <View className="w-3 h-3 rounded-full bg-gray-400" />
                  <Text className="text-xs text-gray-600">No Schedule</Text>
                </View>
              </View>

              <View className="flex-row items-center justify-between mb-3">
              <Text className="text-lg font-bold text-gray-800">Your Assigned Days</Text>
              <Text className="text-xs text-gray-400">Next 7 upcoming</Text>
            </View>

            {(() => {
              const upcoming = getUpcomingAssignedDays();
              const visible = upcoming.slice(0, 7);
              const todayStr = getLocalDateStr(new Date());

              if (visible.length === 0) {
                return (
                  <View className="bg-white rounded-2xl p-8 items-center">
                    <Ionicons name="calendar-outline" size={40} color="#d1d5db" />
                    <Text className="text-gray-400 mt-2 text-center">No upcoming assigned work days</Text>
                    <Text className="text-gray-400 text-xs text-center mt-1">Check back later for your schedule</Text>
                  </View>
                );
              }

              return (
                <>
                  {visible.map(({ assignment, schedule, dateStr }) => {
                    const isTodayAssignment = dateStr === todayStr;
                    return (
                      <View
                        key={assignment.id}
                        className={`bg-white rounded-2xl p-4 mb-3 shadow-sm border ${
                          isTodayAssignment ? 'border-pink-300' : 'border-gray-100'
                        }`}
                      >
                        <View className="flex-row items-center gap-3">
                          <View className="bg-pink-100 p-2 rounded-full">
                            <Ionicons name="checkmark-circle" size={20} color="#ec4899" />
                          </View>
                          <View className="flex-1">
                            <Text className="text-gray-800 font-semibold">{formatFullDate(dateStr)}</Text>
                            {/* ✅ 12-hour format */}
                            <Text className="text-gray-500 text-xs">
                              {format12Hour(schedule?.open_time)} - {format12Hour(schedule?.close_time)}
                            </Text>
                          </View>
                          {isTodayAssignment && (
                            <View className="bg-pink-500 px-2 py-0.5 rounded-full">
                              <Text className="text-white text-[10px] font-semibold">Today</Text>
                            </View>
                          )}
                        </View>
                      </View>
                    );
                  })}

                  {upcoming.length > visible.length && (
                    <Text className="text-gray-400 text-xs text-center mb-2">
                      + {upcoming.length - visible.length} more upcoming day{upcoming.length - visible.length === 1 ? '' : 's'}
                    </Text>
                  )}
                </>
              );
            })()}
            </View>
          </ScrollView>
        );

      case 'appointments':
        return <StaffAppointments refreshing={refreshing} onRefresh={onRefresh} />;

      case 'walkin':
        return <StaffWalkIn onSuccess={() => { onRefresh(); }} />;

      case 'settings':
        return (
          <ScrollView showsVerticalScrollIndicator={false} className="flex-1">
            <View className="px-5 pt-6">
              <Text className="text-3xl font-bold text-gray-800 mb-6">Settings</Text>

              <View className="bg-white rounded-2xl p-5 mb-4 items-center" style={{ elevation: 2 }}>
                {getImageUrl(profileImage) ? (
                  <Image source={{ uri: getImageUrl(profileImage)! }} className="w-20 h-20 rounded-full mb-3" resizeMode="cover" />
                ) : (
                  <View className="bg-pink-100 p-4 rounded-full mb-3">
                    <Ionicons name="person" size={50} color="#ec4899" />
                  </View>
                )}
                <Text className="text-xl font-bold text-gray-800">
                  {user?.first_name} {user?.last_name}
                </Text>
                <Text className="text-gray-500">Salon Staff</Text>
                <Text className="text-gray-500 text-sm">{user?.email}</Text>
                <Text className="text-gray-500 text-sm">{user?.phone_number}</Text>
                <TouchableOpacity className="bg-pink-500 px-6 py-2 rounded-full mt-3" onPress={() => setActiveTab('profile')}>
                  <Text className="text-white font-semibold">View Profile</Text>
                </TouchableOpacity>
              </View>

              <View className="bg-white rounded-2xl p-5 mb-4" style={{ elevation: 2 }}>
                <Text className="text-lg font-semibold text-gray-800 mb-3">Account Settings</Text>

                <TouchableOpacity className="flex-row items-center py-3 border-b border-gray-100" onPress={() => setActiveTab('profile')}>
                  <Ionicons name="person-outline" size={22} color="#ec4899" />
                  <Text className="ml-3 flex-1 text-gray-700">Profile</Text>
                  <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
                </TouchableOpacity>

                <TouchableOpacity className="flex-row items-center py-3 border-b border-gray-100">
                  <Ionicons name="notifications-outline" size={22} color="#ec4899" />
                  <Text className="ml-3 flex-1 text-gray-700">Notifications</Text>
                  <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
                </TouchableOpacity>

                <TouchableOpacity className="flex-row items-center py-3" onPress={() => setShowReportPage(true)}>
                  <Ionicons name="alert-circle-outline" size={22} color="#ef4444" />
                  <Text className="ml-3 flex-1 text-red-600 font-semibold">Report Incident</Text>
                  <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
                </TouchableOpacity>
              </View>

              <TouchableOpacity className="bg-red-500 py-4 rounded-xl mb-6" onPress={handleLogout}>
                <Text className="text-white text-center font-semibold text-lg">Log Out</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        );

      default:
        return null;
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-50" edges={['bottom']}>
      <StatusBar style="light" />

      <View className="flex-1">
        {renderContent()}
      </View>

      <ReportModal />
      <ScheduleOptionsModal />

      <View className="flex-row justify-around items-center border-t border-gray-200 bg-white py-3">
        <TouchableOpacity className="items-center py-1 px-5" onPress={() => goToTab('home')}>
          <Ionicons name={activeTab === 'home' ? "home" : "home-outline"} size={24} color={activeTab === 'home' ? "#ec4899" : "#9ca3af"} />
          <Text className={`text-xs mt-1 ${activeTab === 'home' ? 'text-pink-500 font-semibold' : 'text-gray-400'}`}>Home</Text>
        </TouchableOpacity>

        <TouchableOpacity className="items-center py-1 px-5" onPress={() => goToTab('appointments')}>
          <Ionicons name={activeTab === 'appointments' ? "calendar" : "calendar-outline"} size={24} color={activeTab === 'appointments' ? "#ec4899" : "#9ca3af"} />
          <Text className={`text-xs mt-1 ${activeTab === 'appointments' ? 'text-pink-500 font-semibold' : 'text-gray-400'}`}>Appointments</Text>
        </TouchableOpacity>

        <TouchableOpacity className="items-center py-1 px-5" onPress={() => goToTab('walkin')}>
          <Ionicons name={activeTab === 'walkin' ? "person-add" : "person-add-outline"} size={24} color={activeTab === 'walkin' ? "#ec4899" : "#9ca3af"} />
          <Text className={`text-xs mt-1 ${activeTab === 'walkin' ? 'text-pink-500 font-semibold' : 'text-gray-400'}`}>All Appointments</Text>
        </TouchableOpacity>

        <TouchableOpacity className="items-center py-1 px-5" onPress={() => goToTab('settings')}>
          <Ionicons name={activeTab === 'settings' ? "settings" : "settings-outline"} size={24} color={activeTab === 'settings' ? "#ec4899" : "#9ca3af"} />
          <Text className={`text-xs mt-1 ${activeTab === 'settings' ? 'text-pink-500 font-semibold' : 'text-gray-400'}`}>Settings</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}