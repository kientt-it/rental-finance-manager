"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import dayjs, { type Dayjs } from "dayjs";
import {
  Alert,
  Avatar,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Empty,
  Flex,
  Form,
  Grid,
  Image,
  Input,
  Modal,
  Popover,
  Popconfirm,
  Progress,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableColumnsType,
} from "antd";
import {
  BankOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  DownloadOutlined,
  EditOutlined,
  FileTextOutlined,
  HistoryOutlined,
  HomeOutlined,
  InfoCircleOutlined,
  LinkOutlined,
  PlusOutlined,
  QrcodeOutlined,
  SearchOutlined,
  TeamOutlined,
  UserAddOutlined,
  UploadOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import { createClient } from "@/lib/supabase/browser";
import { formatMoneyInput } from "@/lib/money";
import { financialPeriodEnd, financialPeriodShortLabel, type FinancialPeriod } from "@/lib/financial-periods";

const vnd = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
type SummaryTone = "neutral" | "green" | "blue" | "orange" | "danger";

function rentCycleStatus(startMonth: string, cycleMonths: number, periodStart: string) {
  const start = dayjs(startMonth).startOf("month");
  const period = dayjs(periodStart).startOf("month");
  const monthOffset = period.diff(start, "month");
  const isDue = monthOffset >= 0 && monthOffset % cycleMonths === 0;
  const nextDue = monthOffset < 0 ? start : period.add((cycleMonths - (monthOffset % cycleMonths)) % cycleMonths, "month");
  return { isDue, nextDue };
}

export type OrganizationUser = {
  user_id: string;
  auth_user_id: string | null;
  full_name: string;
  email: string;
  role: "admin" | "member" | string;
  phone: string;
  bank_account: string;
  bank_name: string;
  is_linked: boolean;
};

type NoticeHandler = (message: string) => void;
type SharedProps = { organizationId: string; propertyId: string; onNotice: NoticeHandler };
type PeriodProps = { financialPeriod: FinancialPeriod | null; periodStart: string };

type RentalRoom = {
  id: string;
  code: string;
  floor: number;
  room_type: string;
  residents: string[];
  member_ids: string[];
  base_rent: number;
  rent_billing_cycle_months: number;
  rent_cycle_start_month: string;
  coefficient: number;
  status: "vacant" | "occupied" | "leaving" | "maintenance";
};

type RoomRentSettlement = {
  room_id: string;
  member_id: string;
  is_settled: boolean;
  share_amount: number;
};

type RoomFormValues = {
  code: string;
  floor: number;
  room_type: string;
  coefficient: string;
  member_ids: string[];
  base_rent: string;
  status: RentalRoom["status"];
};

type ExpenseParticipant = { member_id: string; allocated_amount: number; share_weight: number };

const weightPresets = [0.5, 1, 1.5, 2];

function formatWeight(weight: number) {
  const rounded = Math.round(weight * 100) / 100;
  return String(rounded).replace(".", ",");
}

function parseWeightInput(raw: string) {
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 999) return null;
  return Math.round(parsed * 100) / 100;
}

function isCustomWeight(weight: number) {
  return Math.abs(weight - 1) > 0.001;
}
type ExpenseRecord = {
  id: string;
  category: string;
  amount: number;
  expense_date: string;
  payer_member_id: string | null;
  status: "pending" | "completed";
  reference_code: string | null;
  note: string | null;
  expense_member_participants: ExpenseParticipant[];
};

type ExpenseFormValues = {
  category: string;
  amount: string;
  expense_date: Dayjs;
  payer_member_id: string;
  participant_ids: string[];
  status: ExpenseRecord["status"];
  reference_code?: string;
  note?: string;
};

type Settlement = { member_id: string; is_settled: boolean };
type PersonCost = OrganizationUser & { allocated: number; advanced: number; balance: number; paid: boolean };
type PaymentQrSetting = {
  qr_image_data: string | null;
  file_name: string | null;
  account_name: string | null;
  bank_account: string | null;
  bank_name: string | null;
};
type PaymentQrFormValues = { account_name?: string; bank_account?: string; bank_name?: string };

function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Không thể đọc ảnh mã QR."));
    reader.readAsDataURL(file);
  });
}

function chargeableMembers(users: OrganizationUser[]) {
  return users.filter((user) => user.role !== "admin");
}

function parseMoney(value: string) {
  return Number(value.replace(/[^0-9]/g, ""));
}

function errorMessage(error: { message?: string } | null, fallback: string) {
  if (!error?.message) return fallback;
  if (error.message.includes("duplicate")) return "Dữ liệu này đã tồn tại.";
  if (error.message.includes("Account not found")) return "Tài khoản chưa tồn tại. Thành viên cần đăng ký trước khi được thêm.";
  if (error.message.includes("Administrator permission")) return "Bạn không có quyền quản trị viên.";
  return fallback;
}

export function RoomsView({ organizationId, propertyId, onNotice, users, currentMemberId = null, canManage = false, canManageRent = canManage, financialPeriod, periodStart }: SharedProps & PeriodProps & { users: OrganizationUser[]; currentMemberId?: string | null; canManage?: boolean; canManageRent?: boolean }) {
  const [rooms, setRooms] = useState<RentalRoom[]>([]);
  const [rentSettlements, setRentSettlements] = useState<Record<string, RoomRentSettlement>>({});
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RentalRoom | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingSettlementKey, setSavingSettlementKey] = useState<string | null>(null);
  const [form] = Form.useForm<RoomFormValues>();

  const loadRooms = useCallback(async () => {
    if (!propertyId) return;
    setLoading(true);
    const supabase = createClient();
    const [{ data, error }, { data: assignments, error: assignmentError }, settlementResult] = await Promise.all([
      supabase.from("rooms").select("id, code, floor, room_type, residents, base_rent, rent_billing_cycle_months, rent_cycle_start_month, coefficient, status").eq("property_id", propertyId).order("floor", { ascending: false }).order("code"),
      supabase.from("room_member_assignments").select("room_id, member_id").eq("organization_id", organizationId),
      financialPeriod
        ? supabase.from("room_rent_settlements").select("room_id, member_id, is_settled, share_amount").eq("financial_period_id", financialPeriod.id)
        : Promise.resolve({ data: [] as RoomRentSettlement[], error: null }),
    ]);
    if (error || assignmentError) onNotice("Không tải được danh sách phòng. Hãy chạy migration 0009 và 0021.");
    if (settlementResult.error) onNotice("Không tải được trạng thái tiền phòng. Hãy chạy migration 0020.");
    const idsByRoom = new Map<string, string[]>();
    (assignments ?? []).forEach((item) => idsByRoom.set(item.room_id, [...(idsByRoom.get(item.room_id) ?? []), item.member_id]));
    const namesById = new Map(users.map((user) => [user.user_id, user.full_name]));
    setRooms(((data ?? []) as Omit<RentalRoom, "member_ids">[]).map((room) => {
      const member_ids = idsByRoom.get(room.id) ?? [];
      return { ...room, member_ids, base_rent: Number(room.base_rent), rent_billing_cycle_months: Number(room.rent_billing_cycle_months || 1), coefficient: Number(room.coefficient), residents: member_ids.map((id) => namesById.get(id)).filter(Boolean) as string[] };
    }));
    setRentSettlements(Object.fromEntries(((settlementResult.data ?? []) as RoomRentSettlement[]).map((item) => [`${item.room_id}:${item.member_id}`, { ...item, share_amount: Number(item.share_amount) }])));
    setLoading(false);
  }, [financialPeriod, onNotice, organizationId, propertyId, users]);

  useEffect(() => { void loadRooms(); }, [loadRooms]);

  const totalRent = rooms.reduce((sum, room) => sum + room.base_rent, 0);
  const occupiedRooms = rooms.filter((room) => room.status === "occupied").length;
  const residentCount = rooms.reduce((sum, room) => sum + room.residents.length, 0);
  const knownMemberIds = new Set(users.map((user) => user.user_id));
  const rentPaidThisPeriod = rooms.reduce((totals, room) => {
    if (!rentCycleStatus(room.rent_cycle_start_month, room.rent_billing_cycle_months, periodStart).isDue) return totals;
    for (const memberId of room.member_ids) {
      if (!knownMemberIds.has(memberId)) continue;
      const settlement = rentSettlements[`${room.id}:${memberId}`];
      if (!settlement?.is_settled) continue;
      totals.amount += settlement.share_amount;
      totals.people += 1;
    }
    return totals;
  }, { amount: 0, people: 0 });
  const floors = Array.from(new Set(rooms.map((room) => room.floor))).sort((a, b) => b - a);

  function openCreate() {
    setEditingRoom(null);
    form.setFieldsValue({ code: "", floor: 1, room_type: "Phòng tiêu chuẩn", coefficient: "1", member_ids: [], base_rent: "", status: "vacant" });
    setModalOpen(true);
  }

  function openEdit(room: RentalRoom) {
    setEditingRoom(room);
    form.setFieldsValue({
      code: room.code,
      floor: room.floor,
      room_type: room.room_type,
      coefficient: String(room.coefficient),
      member_ids: room.member_ids,
      base_rent: room.base_rent.toLocaleString("vi-VN"),
      status: room.status,
    });
    setModalOpen(true);
  }

  async function saveRoom(values: RoomFormValues) {
    const residents = users.filter((user) => values.member_ids.includes(user.user_id)).map((user) => user.full_name);
    const payload = {
      organization_id: organizationId,
      property_id: propertyId,
      code: values.code.trim().toUpperCase(),
      floor: values.floor,
      room_type: values.room_type.trim(),
      coefficient: Number(values.coefficient.replace(",", ".")),
      residents,
      base_rent: parseMoney(values.base_rent),
      status: values.member_ids.length
        ? (values.status === "vacant" ? "occupied" : values.status)
        : (values.status === "occupied" ? "vacant" : values.status),
    };
    if (!payload.code || !payload.base_rent || !payload.coefficient) return onNotice("Vui lòng nhập đầy đủ thông tin phòng.");
    setSaving(true);
    const supabase = createClient();
    const result = editingRoom
      ? await supabase.from("rooms").update(payload).eq("id", editingRoom.id).select("id").single()
      : await supabase.from("rooms").insert(payload).select("id").single();
    if (result.error) {
      setSaving(false);
      return onNotice(errorMessage(result.error, "Không thể lưu phòng. Vui lòng kiểm tra lại dữ liệu."));
    }
    const roomId = result.data.id;
    const previousMemberIds = editingRoom?.member_ids ?? [];
    const removedMemberIds = previousMemberIds.filter((memberId) => !values.member_ids.includes(memberId));
    const addedMemberIds = values.member_ids.filter((memberId) => !previousMemberIds.includes(memberId));
    const { error: clearError } = removedMemberIds.length
      ? await supabase.from("room_member_assignments").delete().eq("room_id", roomId).in("member_id", removedMemberIds)
      : { error: null };
    const assignmentResult = addedMemberIds.length
      ? await supabase.from("room_member_assignments").insert(addedMemberIds.map((memberId) => ({ room_id: roomId, member_id: memberId, organization_id: organizationId })))
      : { error: null };
    setSaving(false);
    if (clearError || assignmentResult.error) return onNotice("Đã lưu phòng nhưng chưa thể cập nhật thành viên đang ở.");
    setModalOpen(false);
    onNotice(editingRoom ? `Đã cập nhật phòng ${payload.code}.` : `Đã thêm phòng ${payload.code}.`);
    await loadRooms();
  }

  async function deleteRoom(room: RentalRoom) {
    const { error } = await createClient().from("rooms").delete().eq("id", room.id);
    if (error) return onNotice("Không thể xóa phòng đang có hợp đồng hoặc hóa đơn liên quan.");
    onNotice(`Đã xóa phòng ${room.code}.`);
    await loadRooms();
  }

  async function toggleRentSettlement(room: RentalRoom, memberId: string, memberName: string, isSettled: boolean) {
    if (!canManageRent && memberId !== currentMemberId) return onNotice("Bạn chỉ có thể cập nhật trạng thái tiền phòng của mình.");
    if (!financialPeriod) return onNotice("Kỳ tài chính này chưa được tạo.");
    const key = `${room.id}:${memberId}`;
    setSavingSettlementKey(key);
    const { error } = await createClient().rpc("set_room_rent_settlement", {
      target_room_id: room.id,
      target_member_id: memberId,
      target_financial_period_id: financialPeriod.id,
      target_is_settled: isSettled,
    });
    setSavingSettlementKey(null);
    if (error) return onNotice("Không thể cập nhật trạng thái tiền phòng. Hãy kiểm tra migration 0021.");
    const shareAmount = room.member_ids.length
      ? Math.round((room.base_rent * room.rent_billing_cycle_months / room.member_ids.length) * 100) / 100
      : 0;
    setRentSettlements((current) => ({ ...current, [key]: { room_id: room.id, member_id: memberId, is_settled: isSettled, share_amount: shareAmount } }));
    onNotice(isSettled
      ? `Đã xác nhận ${memberName} đóng tiền phòng ${room.code}.`
      : `Đã chuyển ${memberName} về trạng thái chưa đóng tiền phòng ${room.code}.`);
  }

  return (
    <div className="page-stack">
      {!financialPeriod && <Alert type="warning" showIcon title={`Kỳ ${financialPeriodShortLabel(periodStart)} chưa được tạo. Chưa thể cập nhật tiền phòng.`} />}
      <ViewSummary items={[
        { label: "Tổng tiền phòng", value: vnd.format(totalRent), note: `${rooms.length} phòng`, icon: <WalletOutlined />, tone: "neutral" },
        { label: "Phòng đang ở", value: `${occupiedRooms}/${rooms.length}`, note: rooms.length ? `${Math.round(occupiedRooms / rooms.length * 100)}% đang sử dụng` : "Chưa có phòng", icon: <HomeOutlined />, tone: "blue" },
        { label: "Người đang ở", value: `${residentCount} người`, note: "Theo thông tin phòng", icon: <TeamOutlined />, tone: "neutral" },
        { label: "Số tiền đã đóng kỳ này", value: vnd.format(rentPaidThisPeriod.amount), note: `${rentPaidThisPeriod.people}/${residentCount} người đã đóng`, icon: <BankOutlined />, tone: "green" },
      ]} />

      <Flex className="view-actions room-view-actions" justify="flex-end" align="center" gap={12} wrap>
        {canManage && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>Thêm phòng</Button>}
      </Flex>

      {loading ? <Skeleton active paragraph={{ rows: 7 }} /> : !rooms.length ? (
        <Card className="section-card"><Empty description="Chưa có phòng nào">{canManage && <Button type="primary" onClick={openCreate}>Thêm phòng đầu tiên</Button>}</Empty></Card>
      ) : (
        <div className="floor-board">
          {floors.map((floor) => (
            <section className="floor-line" key={floor}>
              <div className="floor-number"><Typography.Text>TẦNG</Typography.Text><strong>{floor}</strong></div>
              <div className="floor-rooms">{rooms.filter((room) => room.floor === floor).map((room) => <RoomCard key={room.id} room={room} users={users} currentMemberId={currentMemberId} compact canManage={canManage} canManageRent={canManageRent} financialPeriod={financialPeriod} periodStart={periodStart} rentSettlements={rentSettlements} savingSettlementKey={savingSettlementKey} onToggleRentSettlement={toggleRentSettlement} onEdit={() => openEdit(room)} onDelete={() => void deleteRoom(room)} />)}</div>
            </section>
          ))}
        </div>
      )}

      <Modal title={editingRoom ? `Chỉnh sửa ${editingRoom.code}` : "Thêm phòng mới"} open={canManage && modalOpen} onCancel={() => setModalOpen(false)} footer={null} forceRender>
        <Form form={form} layout="vertical" onFinish={saveRoom}>
          <Row gutter={12}>
            <Col xs={24} sm={12}><Form.Item name="code" label="Mã phòng" rules={[{ required: true }]}><Input placeholder="P.101" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="floor" label="Tầng" rules={[{ required: true }]}><Input type="number" min={1} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} sm={12}><Form.Item name="room_type" label="Loại phòng" rules={[{ required: true }]}><Input placeholder="Phòng tiêu chuẩn" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="coefficient" label="Hệ số" rules={[{ required: true }]}><Input inputMode="decimal" /></Form.Item></Col>
          </Row>
          <Form.Item name="status" label="Trạng thái" rules={[{ required: true }]}>
            <Select options={[{ value: "vacant", label: "Trống" }, { value: "occupied", label: "Đang ở" }, { value: "leaving", label: "Sắp trống" }, { value: "maintenance", label: "Bảo trì" }]} />
          </Form.Item>
          <Form.Item name="member_ids" label="Thành viên đang ở" extra="Tạo hồ sơ trước tại mục Quản lý thành viên">
            <Select mode="multiple" allowClear optionFilterProp="label" placeholder="Chọn thành viên" options={chargeableMembers(users).map((user) => ({ value: user.user_id, label: user.full_name }))} />
          </Form.Item>
          <Form.Item name="base_rent" label="Giá thuê tháng (VNĐ)" normalize={(value) => formatMoneyInput(String(value ?? ""))} rules={[{ required: true }]}><Input inputMode="numeric" placeholder="3.500.000" /></Form.Item>
          <Button type="primary" htmlType="submit" loading={saving} block>{editingRoom ? "Lưu thay đổi" : "Thêm phòng"}</Button>
        </Form>
      </Modal>

    </div>
  );
}

function RoomCard({ room, users, currentMemberId, compact = false, canManage = false, canManageRent = false, financialPeriod, periodStart, rentSettlements, savingSettlementKey, onToggleRentSettlement, onEdit, onDelete }: {
  room: RentalRoom;
  users: OrganizationUser[];
  currentMemberId: string | null;
  compact?: boolean;
  canManage?: boolean;
  canManageRent?: boolean;
  financialPeriod: FinancialPeriod | null;
  periodStart: string;
  rentSettlements: Record<string, RoomRentSettlement>;
  savingSettlementKey: string | null;
  onToggleRentSettlement: (room: RentalRoom, memberId: string, memberName: string, isSettled: boolean) => Promise<void>;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const statusMap = { vacant: ["Trống", "default"], occupied: ["Đang ở", "success"], leaving: ["Sắp trống", "warning"], maintenance: ["Bảo trì", "purple"] } as const;
  const [statusLabel, statusColor] = statusMap[room.status];
  const residents = room.member_ids.map((memberId) => users.find((user) => user.user_id === memberId)).filter((user): user is OrganizationUser => Boolean(user));
  const cycle = rentCycleStatus(room.rent_cycle_start_month, room.rent_billing_cycle_months, periodStart);
  const cycleRent = room.base_rent * room.rent_billing_cycle_months;
  const shareAmount = room.member_ids.length ? Math.round(cycleRent / room.member_ids.length) : 0;
  const paidCount = residents.filter((resident) => rentSettlements[`${room.id}:${resident.user_id}`]?.is_settled).length;
  return (
    <Card className={`rental-card ${compact ? "compact" : ""}`} hoverable={!compact}>
      <Flex justify="space-between" align="center">
        <Tag color="gold">Tầng {room.floor}</Tag>
        <Space size={2}>
          <Tag color={statusColor}>{statusLabel}</Tag>
          {canManage && <Tooltip title="Chỉnh sửa phòng">
            <Button className="room-action-button" type="text" icon={<EditOutlined />} onClick={onEdit} aria-label={`Chỉnh sửa ${room.code}`}>Sửa</Button>
          </Tooltip>}
          {canManage && <Popconfirm title="Xóa phòng này?" description="Dữ liệu không thể khôi phục." okText="Xóa" cancelText="Hủy" okButtonProps={{ danger: true }} onConfirm={onDelete}>
            <Tooltip title="Xóa phòng"><Button className="room-action-button room-delete-button" type="text" icon={<DeleteOutlined />} aria-label={`Xóa ${room.code}`} /></Tooltip>
          </Popconfirm>}
        </Space>
      </Flex>
      <Flex className="room-title-line" justify="space-between" align="end">
        <div><Typography.Text type="secondary">{room.room_type}</Typography.Text><Typography.Title level={3}>{room.code}</Typography.Title></div>
        <div className="room-rent"><Typography.Text strong>{vnd.format(room.base_rent)}</Typography.Text><span>/ tháng</span></div>
      </Flex>
      <div className="room-rent-settlement">
        <Flex justify="space-between" align="center" gap={10} wrap className="room-rent-settlement-heading">
          <div className="room-rent-settlement-title"><Typography.Text strong>Tiền phòng {financialPeriodShortLabel(periodStart)}</Typography.Text><Typography.Text type="secondary">{room.rent_billing_cycle_months === 1 ? "Đóng hằng tháng" : `${room.rent_billing_cycle_months} tháng/lần`} · chia đều theo số người đang ở</Typography.Text></div>
          {cycle.isDue ? (
            residents.length > 0 && <Typography.Text type="secondary">{paidCount}/{residents.length} đã đóng</Typography.Text>
          ) : (
            <div className="room-resident-pills" aria-label={`Thành viên đang ở ${room.code}`}>
              {residents.length ? residents.map((resident) => (
                <Tag key={resident.user_id} className="room-resident-pill">
                  <Avatar size={20}>{resident.full_name.slice(0, 1).toUpperCase()}</Avatar>
                  <span>{resident.full_name}</span>
                </Tag>
              )) : <Typography.Text type="secondary" className="room-resident-empty">Chưa có người ở</Typography.Text>}
            </div>
          )}
        </Flex>
        {!cycle.isDue ? <div className="room-rent-not-due"><Typography.Text type="secondary">Chưa đến kỳ thu. Kỳ tiếp theo: {cycle.nextDue.format("MM/YYYY")}.</Typography.Text></div> : residents.length ? <div className="room-rent-member-list">{residents.map((resident) => {
          const settlementKey = `${room.id}:${resident.user_id}`;
          const isSettled = Boolean(rentSettlements[settlementKey]?.is_settled);
          const canToggle = canManageRent || resident.user_id === currentMemberId;
          const status = <Tag color={isSettled ? "success" : "warning"}>{isSettled ? "Đã đóng" : "Chưa đóng"}</Tag>;
          return <div className="room-rent-member-row" key={resident.user_id} aria-busy={savingSettlementKey === settlementKey}>
            <Space className="room-rent-member-person" size={10}><Avatar size={28}>{resident.full_name.slice(0, 1).toUpperCase()}</Avatar><div className="room-rent-member-copy"><Typography.Text strong>{resident.full_name}</Typography.Text><Typography.Text type="secondary">{vnd.format(shareAmount)} / kỳ</Typography.Text></div></Space>
            {canToggle ? <Checkbox checked={isSettled} disabled={!financialPeriod || savingSettlementKey === settlementKey} aria-label={`Đánh dấu ${resident.full_name} đã đóng tiền phòng`} onChange={(event) => void onToggleRentSettlement(room, resident.user_id, resident.full_name, event.target.checked)}>{status}</Checkbox> : status}
          </div>;
        })}</div> : <Typography.Text type="secondary">Chưa có người ở</Typography.Text>}
      </div>
      <Flex justify="space-between" className="room-card-meta">
        <Typography.Text type="secondary">Hệ số <b>{room.coefficient}</b></Typography.Text>
        <Typography.Text type="secondary">Tổng / kỳ <b>{vnd.format(cycleRent)}</b></Typography.Text>
      </Flex>
    </Card>
  );
}

function ParticipantWeightPicker({
  value = [],
  onChange,
  users,
  weights,
  draftUnitShare,
  popoverMemberId,
  customWeightDraft,
  onPopoverMemberChange,
  onCustomWeightDraftChange,
  onSetWeight,
  onApplyCustomWeight,
}: {
  value?: string[];
  onChange?: (nextIds: string[]) => void;
  users: OrganizationUser[];
  weights: Record<string, number>;
  draftUnitShare: number;
  popoverMemberId: string | null;
  customWeightDraft: string;
  onPopoverMemberChange: (memberId: string | null, initialDraft?: string) => void;
  onCustomWeightDraftChange: (value: string) => void;
  onSetWeight: (memberId: string, weight: number) => void;
  onApplyCustomWeight: (memberId: string) => void;
}) {
  const selectedIds = Array.isArray(value) ? value : [];

  function handleToggle(memberId: string, checked: boolean) {
    const nextIds = checked
      ? Array.from(new Set([...selectedIds, memberId]))
      : selectedIds.filter((id) => id !== memberId);
    onChange?.(nextIds);
    if (!checked && popoverMemberId === memberId) {
      onPopoverMemberChange(null);
    }
  }

  return (
    <div className="participant-grid">
      {users.map((user) => {
        const isSelected = selectedIds.includes(user.user_id);
        const weight = weights[user.user_id] ?? 1;
        const isCustom = isCustomWeight(weight);
        const memberPreview = isSelected && draftUnitShare > 0 ? Math.round(draftUnitShare * weight) : 0;
        return (
          <div className={`participant-item${isSelected ? " is-selected" : ""}`} key={user.user_id}>
            <Checkbox checked={isSelected} onChange={(event) => handleToggle(user.user_id, event.target.checked)}>
              {user.full_name}
            </Checkbox>
            {isSelected && (
              <Popover
                trigger="click"
                placement="topRight"
                open={popoverMemberId === user.user_id}
                onOpenChange={(open) => {
                  if (open) {
                    onPopoverMemberChange(user.user_id, String(weight));
                  } else if (popoverMemberId === user.user_id) {
                    onPopoverMemberChange(null);
                  }
                }}
                content={
                  <div className="participant-weight-popover">
                    <div className="participant-weight-popover-head">
                      <Typography.Text strong>{user.full_name}</Typography.Text>
                      {memberPreview > 0 && <Typography.Text type="secondary">~{vnd.format(memberPreview)}</Typography.Text>}
                    </div>
                    <div className="participant-weight-presets">
                      {weightPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`participant-weight-preset${Math.abs(weight - preset) < 0.001 ? " is-active" : ""}`}
                          onClick={() => onSetWeight(user.user_id, preset)}
                        >
                          {formatWeight(preset)}×
                        </button>
                      ))}
                    </div>
                    <div className="participant-weight-custom">
                      <Input
                        inputMode="decimal"
                        value={customWeightDraft}
                        onChange={(event) => onCustomWeightDraftChange(event.target.value)}
                        onPressEnter={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          onApplyCustomWeight(user.user_id);
                        }}
                        placeholder="VD: 0.5, 0.25, 1.5"
                        aria-label={`Nhập hệ số cho ${user.full_name}`}
                      />
                      <Button type="primary" onClick={() => onApplyCustomWeight(user.user_id)}>Đặt</Button>
                    </div>
                  </div>
                }
              >
                <button
                  type="button"
                  className={`participant-weight-trigger${isCustom ? " is-custom" : ""}`}
                  aria-label={`Chỉnh hệ số cho ${user.full_name}, hiện tại ${formatWeight(weight)} phần`}
                >
                  {formatWeight(weight)}×
                </button>
              </Popover>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ExpensesView({ organizationId, propertyId, onNotice, users, currentUserEmail, financialPeriod, periodStart }: SharedProps & PeriodProps & { users: OrganizationUser[]; currentUserEmail: string }) {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | ExpenseRecord["status"]>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [participantWeights, setParticipantWeights] = useState<Record<string, number>>({});
  const [weightPopoverMemberId, setWeightPopoverMemberId] = useState<string | null>(null);
  const [customWeightDraft, setCustomWeightDraft] = useState("");
  const [form] = Form.useForm<ExpenseFormValues>();
  const screens = Grid.useBreakpoint();
  const watchedParticipants = Form.useWatch("participant_ids", form);
  const selectedParticipants = Array.isArray(watchedParticipants) ? watchedParticipants : [];
  const watchedAmount = Form.useWatch("amount", form) ?? "";
  const expenseUsers = useMemo(() => chargeableMembers(users), [users]);
  const userMap = useMemo(() => new Map(expenseUsers.map((user) => [user.user_id, user])), [expenseUsers]);

  const parsedDraftAmount = parseMoney(String(watchedAmount));
  const totalDraftWeight = selectedParticipants.reduce((sum, id) => sum + (participantWeights[id] ?? 1), 0);
  const hasCustomDraftWeights = selectedParticipants.some((id) => isCustomWeight(participantWeights[id] ?? 1));
  const draftUnitShare = parsedDraftAmount > 0 && totalDraftWeight > 0 ? parsedDraftAmount / totalDraftWeight : 0;

  const loadExpenses = useCallback(async () => {
    if (!organizationId) return;
    if (!financialPeriod) {
      setExpenses([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const supabase = createClient();
    let { data, error } = await supabase.from("expenses")
      .select("id, category, amount, expense_date, payer_member_id, status, reference_code, note, expense_member_participants(member_id, allocated_amount, share_weight)")
      .eq("organization_id", organizationId)
      .eq("financial_period_id", financialPeriod.id)
      .order("expense_date", { ascending: false });
    if (error && (error.code === "42703" || error.message?.includes("share_weight"))) {
      const fallback = await supabase.from("expenses")
        .select("id, category, amount, expense_date, payer_member_id, status, reference_code, note, expense_member_participants(member_id, allocated_amount)")
        .eq("organization_id", organizationId)
        .eq("financial_period_id", financialPeriod.id)
        .order("expense_date", { ascending: false });
      data = fallback.data as typeof data;
      error = fallback.error;
    }
    if (error) onNotice("Không tải được chi phí. Hãy chạy migration 0006.");
    const normalized = ((data ?? []) as unknown as ExpenseRecord[]).map((expense) => ({
      ...expense,
      amount: Number(expense.amount),
      expense_member_participants: (expense.expense_member_participants ?? []).map((participant) => ({
        ...participant,
        allocated_amount: Number(participant.allocated_amount),
        share_weight: Number(participant.share_weight ?? 1) || 1,
      })),
    }));
    setExpenses(normalized);
    setLoading(false);
  }, [financialPeriod, onNotice, organizationId]);

  useEffect(() => { void loadExpenses(); }, [loadExpenses]);

  const filtered = expenses.filter((expense) => {
    const matchesQuery = expense.category.toLocaleLowerCase("vi").includes(query.toLocaleLowerCase("vi"));
    return matchesQuery && (statusFilter === "all" || expense.status === statusFilter);
  });
  const total = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const completedTotal = expenses.filter((expense) => expense.status === "completed").reduce((sum, expense) => sum + expense.amount, 0);
  const filteredTotal = filtered.reduce((sum, expense) => sum + expense.amount, 0);

  function openCreate() {
    if (!financialPeriod) return onNotice("Kỳ tài chính này chưa được tạo.");
    if (financialPeriod.status === "closed") return onNotice("Kỳ đã đóng nên không thể thêm chi phí.");
    const currentUser = expenseUsers.find((user) => user.email === currentUserEmail) ?? expenseUsers[0];
    const defaultExpenseDate = dayjs(periodStart).isSame(dayjs(), "month") ? dayjs() : dayjs(periodStart);
    setEditingExpense(null);
    setParticipantWeights({});
    setWeightPopoverMemberId(null);
    form.setFieldsValue({ category: "", amount: "", expense_date: defaultExpenseDate, payer_member_id: currentUser?.user_id, participant_ids: expenseUsers.map((user) => user.user_id), status: "completed", reference_code: "", note: "" });
    setModalOpen(true);
  }

  function openEdit(expense: ExpenseRecord) {
    setEditingExpense(expense);
    const nextWeights: Record<string, number> = {};
    for (const participant of expense.expense_member_participants) {
      if (isCustomWeight(participant.share_weight)) {
        nextWeights[participant.member_id] = participant.share_weight;
      }
    }
    setParticipantWeights(nextWeights);
    setWeightPopoverMemberId(null);
    form.setFieldsValue({
      category: expense.category,
      amount: expense.amount.toLocaleString("vi-VN"),
      expense_date: dayjs(expense.expense_date),
      payer_member_id: userMap.has(expense.payer_member_id ?? "") ? expense.payer_member_id! : expenseUsers[0]?.user_id,
      participant_ids: expense.expense_member_participants.map((participant) => participant.member_id).filter((id) => userMap.has(id)),
      status: expense.status,
      reference_code: expense.reference_code ?? "",
      note: expense.note ?? "",
    });
    setModalOpen(true);
  }

  function handlePopoverMemberChange(memberId: string | null, initialDraft?: string) {
    setWeightPopoverMemberId(memberId);
    if (memberId && initialDraft !== undefined) {
      setCustomWeightDraft(initialDraft);
    }
  }

  function setMemberWeight(memberId: string, nextWeight: number) {
    setParticipantWeights((current) => {
      const updated = { ...current };
      if (!isCustomWeight(nextWeight)) delete updated[memberId];
      else updated[memberId] = nextWeight;
      return updated;
    });
    setWeightPopoverMemberId(null);
  }

  function applyCustomWeight(memberId: string) {
    const parsed = parseWeightInput(customWeightDraft);
    if (parsed === null) {
      onNotice("Hệ số phải là số lớn hơn 0 (ví dụ: 0.5, 0.25, 1.5).");
      return;
    }
    setMemberWeight(memberId, parsed);
  }

  async function saveExpense(values: ExpenseFormValues) {
    const amount = parseMoney(values.amount);
    if (!amount || !values.participant_ids.length) return onNotice("Nhập số tiền và chọn ít nhất một thành viên.");
    if (!financialPeriod) return onNotice("Kỳ tài chính này chưa được tạo.");
    if (financialPeriod.status === "closed") return onNotice("Kỳ đã đóng nên không thể chỉnh sửa chi phí.");
    setSaving(true);
    const weightsPayload = Object.fromEntries(values.participant_ids.map((id) => [id, participantWeights[id] ?? 1]));
    const hasCustomWeights = values.participant_ids.some((id) => isCustomWeight(participantWeights[id] ?? 1));
    const baseRpcPayload = {
      target_expense_id: editingExpense?.id ?? null,
      target_property_id: propertyId,
      target_financial_period_id: financialPeriod.id,
      target_category: values.category.trim(),
      target_amount: amount,
      target_expense_date: values.expense_date.format("YYYY-MM-DD"),
      target_payer_member_id: values.payer_member_id,
      target_participant_ids: values.participant_ids,
      target_status: values.status,
      target_reference_code: values.reference_code?.trim() || null,
      target_note: values.note?.trim() || null,
    };
    const supabase = createClient();
    let { error } = await supabase.rpc("save_household_expense", {
      ...baseRpcPayload,
      target_participant_weights: weightsPayload,
    });
    if (error && (error.code === "PGRST202" || error.message?.includes("target_participant_weights"))) {
      if (hasCustomWeights) {
        setSaving(false);
        return onNotice("Cần chạy migration 0030_expense_participant_weights.sql trong Supabase để lưu hệ số chia.");
      }
      const fallback = await supabase.rpc("save_household_expense", baseRpcPayload);
      error = fallback.error;
    }
    setSaving(false);
    if (error) return onNotice(errorMessage(error, "Không thể lưu khoản chi."));
    setModalOpen(false);
    setWeightPopoverMemberId(null);
    onNotice(editingExpense ? "Đã cập nhật khoản chi." : "Đã thêm khoản chi mới.");
    await loadExpenses();
  }

  async function deleteExpense(expense: ExpenseRecord) {
    const supabase = createClient();
    const { error } = await supabase.from("expenses").delete().eq("id", expense.id);
    if (error) return onNotice("Không thể xóa khoản chi này.");
    if (financialPeriod) await supabase.rpc("mark_financial_period_dirty", { target_period_id: financialPeriod.id });
    onNotice(`Đã xóa ${expense.category}.`);
    await loadExpenses();
  }

  const columns: TableColumnsType<ExpenseRecord> = [
    { title: "Ngày", dataIndex: "expense_date", width: 105, render: (date: string) => dayjs(date).format("DD/MM/YYYY") },
    { title: "Nội dung", dataIndex: "category", width: 220, render: (name: string, expense) => <div><Typography.Text strong>{name}</Typography.Text>{expense.reference_code && <Typography.Text type="secondary" className="cell-subtext">Mã: {expense.reference_code}</Typography.Text>}</div> },
    { title: "Tổng chi", dataIndex: "amount", width: 140, align: "right", render: (amount: number) => <Typography.Text strong>{vnd.format(amount)}</Typography.Text> },
    { title: "Người thanh toán", dataIndex: "payer_member_id", width: 155, render: (id: string) => userMap.get(id)?.full_name ?? "—" },
    { title: "Người tham gia", width: 210, responsive: ["xxl"], render: (_, expense) => {
      const items = expense.expense_member_participants
        .map((item) => ({
          id: item.member_id,
          name: userMap.get(item.member_id)?.full_name,
          weight: item.share_weight,
          allocated: item.allocated_amount,
        }))
        .filter((item): item is { id: string; name: string; weight: number; allocated: number } => Boolean(item.name));
      if (!items.length) return "—";
      const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
      const hasWeighted = items.some((item) => isCustomWeight(item.weight));
      return <Flex gap={4} wrap className="participant-preview">
        {items.slice(0, 3).map((item) => (
          <Tag key={item.id} className={isCustomWeight(item.weight) ? "participant-weighted-tag" : undefined}>
            {isCustomWeight(item.weight) ? `${item.name} (${formatWeight(item.weight)}×)` : item.name}
          </Tag>
        ))}
        {(items.length > 3 || hasWeighted) && (
          <Popover
            title={hasWeighted ? `${items.length} người · ${formatWeight(totalWeight)} phần` : `${items.length} người tham gia`}
            content={<div className="participant-popover">
              {items.map((item) => (
                <div className="participant-popover-row" key={item.id}>
                  <span>{item.name}{isCustomWeight(item.weight) ? ` (${formatWeight(item.weight)}×)` : ""}</span>
                  <strong>{vnd.format(Math.round(item.allocated))}</strong>
                </div>
              ))}
            </div>}
          >
            <Tag className="participant-more">{items.length > 3 ? `+${items.length - 3}` : `${formatWeight(totalWeight)} phần`}</Tag>
          </Popover>
        )}
      </Flex>;
    } },
    { title: "Trạng thái", dataIndex: "status", width: 115, render: (status: ExpenseRecord["status"]) => <Tag color={status === "completed" ? "success" : "warning"}>{status === "completed" ? "Hoàn thành" : "Chờ xử lý"}</Tag> },
    { title: "Thao tác", width: 100, fixed: "right", render: (_, expense) => <Space size={2}><Button type="text" icon={<EditOutlined />} aria-label={`Sửa ${expense.category}`} disabled={financialPeriod?.status === "closed"} onClick={() => openEdit(expense)} /><Popconfirm title="Xóa khoản chi?" okText="Xóa" cancelText="Hủy" okButtonProps={{ danger: true }} disabled={financialPeriod?.status === "closed"} onConfirm={() => void deleteExpense(expense)}><Button type="text" danger icon={<DeleteOutlined />} aria-label={`Xóa ${expense.category}`} disabled={financialPeriod?.status === "closed"} /></Popconfirm></Space> },
  ];

  function expenseActions(expense: ExpenseRecord, withLabels = false) {
    const disabled = financialPeriod?.status === "closed";
    return <Space size={4} className="expense-mobile-actions">
      <Button type="text" icon={<EditOutlined />} disabled={disabled} onClick={() => openEdit(expense)}>{withLabels ? "Sửa" : null}</Button>
      <Popconfirm title="Xóa khoản chi?" okText="Xóa" cancelText="Hủy" okButtonProps={{ danger: true }} disabled={disabled} onConfirm={() => void deleteExpense(expense)}><Button type="text" danger icon={<DeleteOutlined />} disabled={disabled}>{withLabels ? "Xóa" : null}</Button></Popconfirm>
    </Space>;
  }

  return (
    <div className="page-stack">
      {!financialPeriod && <Alert type="warning" showIcon title={`Kỳ ${financialPeriodShortLabel(periodStart)} chưa được tạo.`} />}
      {financialPeriod?.status === "closed" && <Alert type="info" showIcon title={`Kỳ ${financialPeriodShortLabel(periodStart)} đã đóng. Dữ liệu đang ở chế độ chỉ đọc.`} />}
      <ViewSummary items={[
        { label: "Tổng chi phí", value: vnd.format(total), note: `${expenses.length} khoản`, icon: <WalletOutlined />, tone: "neutral" },
        { label: "Đã hoàn thành", value: vnd.format(completedTotal), note: `${expenses.filter((item) => item.status === "completed").length} khoản`, icon: <CheckCircleFilled />, tone: "green" },
        { label: "Chờ xử lý", value: vnd.format(total - completedTotal), note: `${expenses.filter((item) => item.status === "pending").length} khoản`, icon: <InfoCircleOutlined />, tone: "orange" },
        { label: "Thành viên", value: `${expenseUsers.length} người`, note: "Tham gia", icon: <TeamOutlined />, tone: "neutral" },
      ]} />
      <Card className="section-card expense-management-card" title={<div><span>Chi phí sinh hoạt</span><Typography.Text type="secondary" className="card-title-note">Tổng hợp chi phí trong kỳ {financialPeriodShortLabel(periodStart)}</Typography.Text></div>} extra={<Button type="primary" icon={<PlusOutlined />} onClick={openCreate} disabled={!expenseUsers.length || !financialPeriod || financialPeriod.status === "closed"}>Thêm chi phí</Button>}>
        <Flex className="table-toolbar" gap={10} wrap>
          <Input allowClear prefix={<SearchOutlined />} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm khoản chi..." className="table-search" />
          <Select className="status-filter" value={statusFilter} onChange={(value) => setStatusFilter(value as typeof statusFilter)} options={[{ value: "all", label: "Tất cả trạng thái" }, { value: "completed", label: "Hoàn thành" }, { value: "pending", label: "Chờ xử lý" }]} />
        </Flex>
        {screens.md === false ? (
          loading ? <Skeleton active paragraph={{ rows: 7 }} /> : filtered.length ? <div className="expense-mobile-list">
            {filtered.map((expense) => {
              const participantItems = expense.expense_member_participants
                .map((item) => ({ id: item.member_id, name: userMap.get(item.member_id)?.full_name, weight: item.share_weight }))
                .filter((item): item is { id: string; name: string; weight: number } => Boolean(item.name));
              const totalWeight = participantItems.reduce((sum, item) => sum + item.weight, 0);
              const hasWeighted = participantItems.some((item) => isCustomWeight(item.weight));
              return <Card size="small" className="expense-mobile-card" key={expense.id}>
                <Flex justify="space-between" align="start" gap={10}>
                  <div className="expense-mobile-heading"><Typography.Text type="secondary">{dayjs(expense.expense_date).format("DD/MM/YYYY")}</Typography.Text><Typography.Text strong>{expense.category}</Typography.Text></div>
                  <Tag color={expense.status === "completed" ? "success" : "warning"}>{expense.status === "completed" ? "Hoàn thành" : "Chờ xử lý"}</Tag>
                </Flex>
                <div className="expense-mobile-amount"><Typography.Text type="secondary">Tổng chi</Typography.Text><Typography.Text strong>{vnd.format(expense.amount)}</Typography.Text></div>
                <div className="expense-mobile-details">
                  <span><Typography.Text type="secondary">Người thanh toán</Typography.Text><Typography.Text>{userMap.get(expense.payer_member_id ?? "")?.full_name ?? "—"}</Typography.Text></span>
                  <span><Typography.Text type="secondary">Mã tham chiếu</Typography.Text><Typography.Text>{expense.reference_code || "—"}</Typography.Text></span>
                  <span className="expense-mobile-participants">
                    <Typography.Text type="secondary">
                      Người tham gia ({participantItems.length}{hasWeighted ? ` · ${formatWeight(totalWeight)} phần` : ""})
                    </Typography.Text>
                    <Flex gap={4} wrap>
                      {participantItems.length ? participantItems.map((item) => (
                        <Tag key={item.id} className={isCustomWeight(item.weight) ? "participant-weighted-tag" : undefined}>
                          {isCustomWeight(item.weight) ? `${item.name} (${formatWeight(item.weight)}×)` : item.name}
                        </Tag>
                      )) : <Typography.Text>—</Typography.Text>}
                    </Flex>
                  </span>
                  {expense.note && <span className="expense-mobile-note"><Typography.Text type="secondary">Ghi chú</Typography.Text><Typography.Text>{expense.note}</Typography.Text></span>}
                </div>
                {expenseActions(expense, true)}
              </Card>;
            })}
            <Flex className="expense-mobile-total" justify="space-between"><Typography.Text>Tổng theo bộ lọc</Typography.Text><Typography.Text strong>{vnd.format(filteredTotal)}</Typography.Text></Flex>
          </div> : <Empty description="Chưa có khoản chi nào" />
        ) : <Table rowKey="id" loading={loading} columns={columns} dataSource={filtered} pagination={false} scroll={{ x: "max-content" }} locale={{ emptyText: <Empty description="Chưa có khoản chi nào" /> }} summary={() => filtered.length ? <Table.Summary.Row><Table.Summary.Cell index={0} colSpan={2} align="right">Tổng theo bộ lọc</Table.Summary.Cell><Table.Summary.Cell index={2} align="right"><Typography.Text strong>{vnd.format(filteredTotal)}</Typography.Text></Table.Summary.Cell><Table.Summary.Cell index={3} colSpan={screens.xxl ? 4 : 3} /></Table.Summary.Row> : null} />}
      </Card>

      <Modal title={editingExpense ? "Chỉnh sửa chi phí" : "Thêm chi phí"} open={modalOpen} onCancel={() => { setWeightPopoverMemberId(null); setModalOpen(false); }} footer={null} width={680} forceRender>
        <Form form={form} layout="vertical" onFinish={saveExpense}>
          <Row gutter={12}>
            <Col xs={24} sm={14}><Form.Item name="category" label="Nội dung" rules={[{ required: true }]}><Input placeholder="Ví dụ: Tiền điện" /></Form.Item></Col>
            <Col xs={24} sm={10}><Form.Item name="amount" label="Số tiền (VNĐ)" normalize={(value) => formatMoneyInput(String(value ?? ""))} rules={[{ required: true }]}><Input inputMode="numeric" placeholder="1.500.000" /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} sm={12}><Form.Item name="expense_date" label="Ngày chi" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" style={{ width: "100%" }} disabledDate={(date) => date.isBefore(dayjs(periodStart), "day") || !date.isBefore(dayjs(financialPeriodEnd(periodStart)), "day")} /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="status" label="Trạng thái" rules={[{ required: true }]}><Select options={[{ value: "completed", label: "Hoàn thành" }, { value: "pending", label: "Chờ xử lý" }]} /></Form.Item></Col>
          </Row>
          <Form.Item name="payer_member_id" label="Người thanh toán" rules={[{ required: true }]}><Select options={expenseUsers.map((user) => ({ value: user.user_id, label: `${user.full_name}${user.is_linked ? "" : " — chưa liên kết tài khoản"}` }))} /></Form.Item>
          <div className="participant-field-heading">
            <Typography.Text strong><span className="required-mark">*</span> Người tham gia</Typography.Text>
            <Space size={10}>
              {hasCustomDraftWeights && <Button type="link" size="small" onClick={() => setParticipantWeights({})}>Đặt lại 1×</Button>}
              <Button type="link" size="small" onClick={() => form.setFieldValue("participant_ids", selectedParticipants.length === expenseUsers.length ? [] : expenseUsers.map((user) => user.user_id))}>{selectedParticipants.length === expenseUsers.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}</Button>
            </Space>
          </div>
          <Form.Item
            name="participant_ids"
            rules={[{ required: true, message: "Chọn ít nhất một người" }]}
            extra={
              <div className="participant-summary-bar">
                <span>
                  Đã chọn {selectedParticipants.length}/{expenseUsers.length} người
                  {hasCustomDraftWeights ? ` · Tổng ${formatWeight(totalDraftWeight)} phần` : ""}
                  {draftUnitShare > 0 ? ` · ~${vnd.format(Math.round(draftUnitShare))}/${hasCustomDraftWeights ? "phần" : "người"}` : ""}
                </span>
              </div>
            }
          >
            <ParticipantWeightPicker
              users={expenseUsers}
              weights={participantWeights}
              draftUnitShare={draftUnitShare}
              popoverMemberId={weightPopoverMemberId}
              customWeightDraft={customWeightDraft}
              onPopoverMemberChange={handlePopoverMemberChange}
              onCustomWeightDraftChange={setCustomWeightDraft}
              onSetWeight={setMemberWeight}
              onApplyCustomWeight={applyCustomWeight}
            />
          </Form.Item>
          <Row gutter={12}>
            <Col xs={24} sm={12}><Form.Item name="reference_code" label="Mã tham chiếu"><Input /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
          </Row>
          <Button type="primary" htmlType="submit" loading={saving} block>{editingExpense ? "Lưu thay đổi" : "Thêm chi phí"}</Button>
        </Form>
      </Modal>
    </div>
  );
}

function usePeopleCosts(organizationId: string, propertyId: string, users: OrganizationUser[], financialPeriod: FinancialPeriod | null, onError?: NoticeHandler) {
  const [people, setPeople] = useState<PersonCost[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!organizationId || !propertyId) return;
    if (!financialPeriod) {
      setExpenses([]);
      setPeople(chargeableMembers(users).map((user) => ({ ...user, allocated: 0, advanced: 0, balance: 0, paid: false })));
      setError("");
      setLoading(false);
      return;
    }
    setLoading(true);
    const supabase = createClient();
    const [{ data: expenseRows, error: expenseError }, { data: settlementRows, error: settlementError }] = await Promise.all([
      supabase.from("expenses").select("id, category, amount, expense_date, payer_member_id, status, reference_code, note, expense_member_participants(member_id, allocated_amount)").eq("organization_id", organizationId).eq("financial_period_id", financialPeriod.id),
      supabase.from("household_member_settlements").select("member_id, is_settled").eq("property_id", propertyId).eq("financial_period_id", financialPeriod.id),
    ]);
    setError(expenseError || settlementError ? "Không tải được dữ liệu đối soát. Hãy kiểm tra kết nối và migration 0013." : "");
    if (expenseError || settlementError) onError?.("Không tải được dữ liệu đối soát. Hãy chạy migration 0013.");
    const normalizedExpenses = ((expenseRows ?? []) as unknown as ExpenseRecord[]).map((expense) => ({ ...expense, amount: Number(expense.amount), expense_member_participants: (expense.expense_member_participants ?? []).map((item) => ({ ...item, allocated_amount: Number(item.allocated_amount), share_weight: Number(item.share_weight ?? 1) || 1 })) }));
    const paidMap = new Map(((settlementRows ?? []) as Settlement[]).map((item) => [item.member_id, item.is_settled]));
    setExpenses(normalizedExpenses);
    setPeople(chargeableMembers(users).map((user) => {
      const allocated = normalizedExpenses.reduce((sum, expense) => sum + (expense.expense_member_participants.find((item) => item.member_id === user.user_id)?.allocated_amount ?? 0), 0);
      const advanced = normalizedExpenses.filter((expense) => expense.payer_member_id === user.user_id).reduce((sum, expense) => sum + expense.amount, 0);
      return { ...user, allocated, advanced, balance: allocated - advanced, paid: paidMap.get(user.user_id) ?? false };
    }));
    setLoading(false);
  }, [financialPeriod, onError, organizationId, propertyId, users]);

  useEffect(() => { void load(); }, [load]);
  return { people, expenses, loading, error, reload: load };
}

export function PeopleCostsView({ organizationId, propertyId, users, onNotice, canManageQr = false, canManageSettlements = false, currentMemberId, financialPeriod, periodStart }: SharedProps & PeriodProps & { users: OrganizationUser[]; canManageQr?: boolean; canManageSettlements?: boolean; currentMemberId: string | null }) {
  const [filter, setFilter] = useState<"Tất cả" | "Chưa đóng" | "Đã đóng">("Tất cả");
  const screens = Grid.useBreakpoint();
  const [qrOpen, setQrOpen] = useState(false);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrFileName, setQrFileName] = useState<string | null>(null);
  const [qrAccountName, setQrAccountName] = useState("");
  const [qrBankAccount, setQrBankAccount] = useState("");
  const [qrBankName, setQrBankName] = useState("");
  const [qrLoading, setQrLoading] = useState(true);
  const [qrSaving, setQrSaving] = useState(false);
  const [qrError, setQrError] = useState("");
  const [celebrating, setCelebrating] = useState(false);
  const qrInputRef = useRef<HTMLInputElement>(null);
  const { people, expenses, loading, reload } = usePeopleCosts(organizationId, propertyId, users, financialPeriod, onNotice);
  const visible = people.filter((person) => filter === "Tất cả" || (filter === "Đã đóng" ? person.paid : !person.paid));
  const total = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const unpaid = people.filter((person) => !person.paid && person.balance > 0);
  const unpaidTotal = unpaid.reduce((sum, person) => sum + person.balance, 0);
  const collectedTotal = people.filter((person) => person.paid && person.balance > 0).reduce((sum, person) => sum + person.balance, 0);
  const collectibleTotal = people.filter((person) => person.balance > 0).reduce((sum, person) => sum + person.balance, 0);
  const paidPercent = collectibleTotal ? Math.round(collectedTotal / collectibleTotal * 100) : 0;
  const receiver = [...people].sort((a, b) => a.balance - b.balance)[0];

  const loadPaymentQr = useCallback(async () => {
    if (!propertyId) return;
    setQrLoading(true);
    setQrError("");
    const { data, error } = await createClient()
      .from("payment_qr_settings")
      .select("qr_image_data, file_name, account_name, bank_account, bank_name")
      .eq("property_id", propertyId)
      .maybeSingle();
    if (error) {
      setQrImage(null);
      setQrFileName(null);
      setQrAccountName("");
      setQrBankAccount("");
      setQrBankName("");
      setQrError("Không tải được mã QR. Quản trị viên cần chạy migration 0017_payment_qr_information.sql.");
    } else {
      const setting = data as PaymentQrSetting | null;
      setQrImage(setting?.qr_image_data ?? null);
      setQrFileName(setting?.file_name ?? null);
      setQrAccountName(setting?.account_name ?? "");
      setQrBankAccount(setting?.bank_account ?? "");
      setQrBankName(setting?.bank_name ?? "");
    }
    setQrLoading(false);
  }, [propertyId]);

  useEffect(() => { void loadPaymentQr(); }, [loadPaymentQr]);

  async function importPaymentQr(file: File) {
    if (!canManageQr) {
      onNotice("Chỉ quản trị viên mới được thay đổi mã QR.");
      return;
    }
    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      onNotice("Chỉ hỗ trợ ảnh QR định dạng PNG, JPG hoặc WebP.");
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      onNotice("Ảnh QR tối đa 1,5 MB. Hãy chọn ảnh nhỏ hơn.");
      return;
    }

    setQrSaving(true);
    try {
      const imageData = await fileToDataUrl(file);
      const { error } = await createClient().from("payment_qr_settings").upsert({
        property_id: propertyId,
        organization_id: organizationId,
        qr_image_data: imageData,
        file_name: file.name.slice(0, 160),
        updated_at: new Date().toISOString(),
      }, { onConflict: "property_id" });
      if (error) {
        setQrError("Không thể lưu ảnh QR. Hãy kiểm tra migration 0017 và quyền quản trị viên.");
        onNotice("Không thể lưu ảnh mã QR.");
        return;
      }
      setQrImage(imageData);
      setQrFileName(file.name);
      setQrError("");
      onNotice("Đã cập nhật mã QR thanh toán.");
    } catch {
      onNotice("Không thể đọc ảnh mã QR.");
    } finally {
      setQrSaving(false);
    }
  }

  async function removePaymentQr() {
    if (!canManageQr) {
      onNotice("Chỉ quản trị viên mới được xóa mã QR.");
      return;
    }
    setQrSaving(true);
    const { error } = await createClient().from("payment_qr_settings").update({ qr_image_data: null, file_name: null, updated_at: new Date().toISOString() }).eq("property_id", propertyId);
    setQrSaving(false);
    if (error) {
      onNotice("Không thể xóa mã QR.");
      return;
    }
    setQrImage(null);
    setQrFileName(null);
    setQrError("");
    onNotice("Đã xóa mã QR thanh toán.");
  }

  function downloadPaymentQr() {
    if (!qrImage) return;
    const link = document.createElement("a");
    link.href = qrImage;
    link.download = qrFileName?.replace(/[\\/:*?"<>|]/g, "-") || "ma-qr-thanh-toan.png";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function copyQrValue(value: string, label: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      onNotice(`Đã sao chép ${label}.`);
    } catch {
      onNotice(`Không thể sao chép ${label}.`);
    }
  }

  async function togglePaid(person: PersonCost, paid: boolean) {
    const isOwnSettlement = Boolean(currentMemberId) && person.user_id === currentMemberId;
    if (!canManageSettlements && !isOwnSettlement) return onNotice("Bạn chỉ có thể xác nhận thanh toán cho chính mình.");
    if (!financialPeriod) return onNotice("Kỳ tài chính này chưa được tạo.");
    const supabase = createClient();
    const { error } = await supabase.from("household_member_settlements").upsert({ organization_id: organizationId, property_id: propertyId, member_id: person.user_id, period: periodStart, financial_period_id: financialPeriod.id, is_settled: paid, settled_at: paid ? new Date().toISOString() : null, updated_at: new Date().toISOString() }, { onConflict: "property_id,member_id,period" });
    if (error) return onNotice("Không thể cập nhật trạng thái thanh toán.");
    await supabase.rpc("mark_financial_period_dirty", { target_period_id: financialPeriod.id });
    onNotice(canManageSettlements
      ? (paid ? `Đã xác nhận ${person.full_name} đã đóng.` : `Đã chuyển ${person.full_name} về trạng thái chưa đóng.`)
      : (paid ? `Đã xác nhận bạn thanh toán ${vnd.format(Math.max(person.balance, 0))}.` : "Đã chuyển trạng thái của bạn về chưa thanh toán."));
    if (paid) {
      setCelebrating(false);
      window.setTimeout(() => setCelebrating(true), 20);
      window.setTimeout(() => setCelebrating(false), 2400);
    }
    await reload();
  }

  function settlementControl(person: PersonCost) {
    const isOwnRow = person.user_id === currentMemberId;
    const canToggle = canManageSettlements || isOwnRow;
    return <div className={canToggle ? "own-settlement" : "locked-settlement"} title={canManageSettlements ? `Cập nhật trạng thái của ${person.full_name}` : isOwnRow ? "Xác nhận trạng thái thanh toán của bạn" : "Chỉ thành viên này hoặc quản trị viên mới được xác nhận"}><Checkbox checked={person.paid} disabled={!canToggle || !financialPeriod} onChange={(event) => void togglePaid(person, event.target.checked)}><Tag color={person.paid ? "success" : "warning"}>{person.paid ? "Đã đóng" : "Chưa đóng"}</Tag></Checkbox></div>;
  }

  const columns: TableColumnsType<PersonCost> = [
    { title: "Thành viên", dataIndex: "full_name", width: 180, fixed: "left", render: (name: string) => <Space><Avatar>{name.slice(0, 1).toUpperCase()}</Avatar><Typography.Text strong>{name}</Typography.Text></Space> },
    { title: "Phần chi phí", dataIndex: "allocated", width: 145, responsive: ["md"], render: (amount: number) => vnd.format(amount) },
    { title: "Đã ứng", dataIndex: "advanced", width: 145, responsive: ["md"], render: (amount: number) => vnd.format(amount) },
    { title: "Đối soát", dataIndex: "balance", width: 185, responsive: ["md"], render: (balance: number) => <div className="balance-cell"><Typography.Text type="secondary" className="cell-subtext">{balance < 0 ? "Được nhận lại" : "Cần đóng"}</Typography.Text><Typography.Text strong type={balance < 0 ? "success" : "danger"}>{vnd.format(Math.abs(balance))}</Typography.Text></div> },
    { title: "STK - Ngân hàng", width: 190, responsive: ["md"], render: (_, person) => <div><Typography.Text strong>{person.bank_account || "—"}</Typography.Text><Typography.Text type="secondary" className="cell-subtext">{person.bank_name || "Chưa cập nhật"}</Typography.Text></div> },
    { title: "Đã đóng", dataIndex: "paid", width: 165, render: (_, person) => settlementControl(person) },
  ];

  return (
    <div className="page-stack">
      {celebrating && <div className="confetti-layer" aria-hidden="true">{Array.from({ length: 42 }, (_, index) => <i key={index} style={{ "--confetti-x": `${(index * 47) % 100}vw`, "--confetti-drift": `${((index * 31) % 180) - 90}px`, "--confetti-delay": `${(index % 9) * 0.055}s`, "--confetti-rotate": `${(index * 73) % 360}deg`, "--confetti-color": ["#087a58", "#f5b942", "#e85d75", "#4f8ee8", "#8f63d8"][index % 5] } as CSSProperties} />)}</div>}
      {!financialPeriod && <Alert type="warning" showIcon title={`Kỳ ${financialPeriodShortLabel(periodStart)} chưa được tạo.`} />}
      {financialPeriod?.status === "closed" && <Alert type="info" showIcon title={`Kỳ ${financialPeriodShortLabel(periodStart)} đã đóng. Không thể thêm hoặc sửa chi phí; trạng thái “Đã đóng” vẫn có thể cập nhật.`} />}
      <Card className="payment-banner"><Row align="middle" gutter={[20, 20]}><Col flex="auto"><Typography.Text className="banner-eyebrow">KỲ THANH TOÁN {financialPeriodShortLabel(periodStart)}</Typography.Text><Typography.Title level={3}>Đối soát chi phí thành viên</Typography.Title><Typography.Paragraph>Dữ liệu chỉ được tính từ các khoản chi thuộc kỳ đang chọn.</Typography.Paragraph></Col><Col><div className="payment-progress"><Progress type="circle" percent={paidPercent} size={screens.md === false ? 68 : 90} strokeColor="#ffffff" railColor="rgba(255,255,255,.2)" styles={{ indicator: { color: "#ffffff" } }} /><span>Đã hoàn thành</span></div></Col></Row></Card>
      <ViewSummary items={[
        { label: "Chi phí cần chia", value: vnd.format(total), note: `${expenses.length} khoản trong kỳ`, icon: <WalletOutlined />, tone: "neutral" },
        { label: "Thành viên", value: `${people.length} người`, note: "Tham gia đối soát", icon: <TeamOutlined />, tone: "neutral" },
        { label: "Chưa thanh toán", value: `${unpaid.length} người`, note: vnd.format(unpaidTotal), icon: <InfoCircleOutlined />, tone: "orange" },
        { label: "Người nhận hoàn", value: receiver && receiver.balance < 0 ? receiver.full_name : "—", note: receiver && receiver.balance < 0 ? vnd.format(Math.abs(receiver.balance)) : "Không có", icon: <BankOutlined />, tone: "green" },
      ]} />
      <Card className="section-card people-cost-management-card" title={<div><span>Đối soát thành viên</span><Typography.Text type="secondary" className="card-title-note">{canManageSettlements ? "Quản trị viên có thể cập nhật trạng thái đã đóng cho mọi thành viên" : "Mỗi thành viên chỉ xác nhận được trạng thái thanh toán của chính mình"}</Typography.Text></div>} extra={<Space wrap className="people-cost-actions"><Button icon={<QrcodeOutlined />} onClick={() => setQrOpen(true)}>Mã QR</Button><Segmented value={filter} options={["Tất cả", "Chưa đóng", "Đã đóng"]} onChange={(value) => setFilter(value as typeof filter)} /></Space>}>
        {screens.md === false ? (
          loading ? <Skeleton active paragraph={{ rows: 8 }} /> : visible.length ? <div className="people-cost-mobile-list">{visible.map((person) => <Card size="small" className="people-cost-mobile-card" key={person.user_id}>
            <Flex justify="space-between" align="center" gap={10}><Space><Avatar>{person.full_name.slice(0, 1).toUpperCase()}</Avatar><Typography.Text strong>{person.full_name}</Typography.Text></Space>{settlementControl(person)}</Flex>
            <div className="people-cost-mobile-money">
              <span><Typography.Text type="secondary">Phần chi phí</Typography.Text><Typography.Text strong>{vnd.format(person.allocated)}</Typography.Text></span>
              <span><Typography.Text type="secondary">Đã ứng</Typography.Text><Typography.Text strong>{vnd.format(person.advanced)}</Typography.Text></span>
              <span className="people-cost-mobile-balance"><Typography.Text type="secondary">{person.balance < 0 ? "Được nhận lại" : "Cần đóng"}</Typography.Text><Typography.Text strong type={person.balance < 0 ? "success" : "danger"}>{vnd.format(Math.abs(person.balance))}</Typography.Text></span>
            </div>
            <div className="people-cost-mobile-bank"><BankOutlined /><span><Typography.Text strong>{person.bank_account || "Chưa cập nhật số tài khoản"}</Typography.Text><Typography.Text type="secondary">{person.bank_name || "Chưa cập nhật ngân hàng"}</Typography.Text></span></div>
          </Card>)}</div> : <Empty description="Chưa có dữ liệu đối soát" />
        ) : <Table className="people-cost-table" rowKey="user_id" loading={loading} columns={columns} dataSource={visible} pagination={false} scroll={{ x: "max-content" }} locale={{ emptyText: <Empty description="Chưa có dữ liệu đối soát" /> }} />}
      </Card>

      <Modal
        title={<Space><QrcodeOutlined /><span>Mã QR thanh toán</span></Space>}
        open={qrOpen}
        onCancel={() => setQrOpen(false)}
        centered
        width={460}
        className="payment-qr-modal"
        footer={<Button onClick={() => setQrOpen(false)}>Đóng</Button>}
      >
        <div className="qr-content">
          {qrLoading ? <Skeleton.Image active className="payment-qr-skeleton" /> : qrImage ? (
            <>
              <div className="payment-qr-frame"><Image src={qrImage} alt="Mã QR thanh toán" preview /></div>
            </>
          ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={canManageQr ? "Chưa có mã QR. Hãy tải ảnh QR lên." : "Quản trị viên chưa cập nhật mã QR."} />}

          {(qrAccountName || qrBankAccount || qrBankName) && <div className="qr-payment-info">
            <Typography.Text type="secondary">Thông tin nhận thanh toán</Typography.Text>
            {qrAccountName && <Typography.Text strong>{qrAccountName}</Typography.Text>}
            {(qrBankName || qrBankAccount) && <Typography.Text>{[qrBankName, qrBankAccount].filter(Boolean).join(" · ")}</Typography.Text>}
            {qrBankAccount && <Button size="small" icon={<CopyOutlined />} onClick={() => void copyQrValue(qrBankAccount, "số tài khoản")}>Sao chép STK</Button>}
          </div>}

          {qrError && <Alert type="error" showIcon title={qrError} />}

          {(qrImage || canManageQr) && (
            <Space wrap className="payment-qr-controls">
              {qrImage && <Button icon={<DownloadOutlined />} onClick={downloadPaymentQr}>Tải QR về máy</Button>}
              {canManageQr && (
                <>
                  <input
                    ref={qrInputRef}
                    className="visually-hidden-file"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      if (file) void importPaymentQr(file);
                      event.currentTarget.value = "";
                    }}
                  />
                  <Button type="primary" icon={<UploadOutlined />} loading={qrSaving} onClick={() => qrInputRef.current?.click()}>{qrImage ? "Thay ảnh QR" : "Tải ảnh QR lên"}</Button>
                  {qrImage && <Popconfirm title="Xóa mã QR hiện tại?" okText="Xóa" cancelText="Hủy" onConfirm={() => void removePaymentQr()}><Button danger icon={<DeleteOutlined />} loading={qrSaving}>Xóa ảnh</Button></Popconfirm>}
                </>
              )}
            </Space>
          )}
        </div>
      </Modal>
    </div>
  );
}

export function PaymentQrManagement({ organizationId, propertyId, onNotice }: SharedProps) {
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrFileName, setQrFileName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [form] = Form.useForm<PaymentQrFormValues>();

  const loadQr = useCallback(async () => {
    if (!propertyId) return;
    setLoading(true);
    setError("");
    const { data, error: loadError } = await createClient().from("payment_qr_settings")
      .select("qr_image_data, file_name, account_name, bank_account, bank_name")
      .eq("property_id", propertyId)
      .maybeSingle();
    if (loadError) {
      setError("Không tải được mã QR thanh toán. Hãy kiểm tra migration 0017.");
      setQrImage(null);
      setQrFileName(null);
      form.resetFields();
    } else {
      const setting = data as PaymentQrSetting | null;
      setQrImage(setting?.qr_image_data ?? null);
      setQrFileName(setting?.file_name ?? null);
      form.setFieldsValue({ account_name: setting?.account_name ?? "", bank_account: setting?.bank_account ?? "", bank_name: setting?.bank_name ?? "" });
    }
    setLoading(false);
  }, [form, propertyId]);

  useEffect(() => { void loadQr(); }, [loadQr]);

  async function saveQr(file: File) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return onNotice("Chỉ hỗ trợ ảnh QR định dạng PNG, JPG hoặc WebP.");
    if (file.size > 1.5 * 1024 * 1024) return onNotice("Ảnh QR tối đa 1,5 MB. Hãy chọn ảnh nhỏ hơn.");
    setSaving(true);
    try {
      const imageData = await fileToDataUrl(file);
      const values = form.getFieldsValue();
      const { error: saveError } = await createClient().from("payment_qr_settings").upsert({
        property_id: propertyId,
        organization_id: organizationId,
        qr_image_data: imageData,
        file_name: file.name.slice(0, 160),
        account_name: values.account_name?.trim() || null,
        bank_account: values.bank_account?.trim() || null,
        bank_name: values.bank_name?.trim() || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "property_id" });
      if (saveError) throw saveError;
      setQrImage(imageData);
      setQrFileName(file.name);
      setError("");
      onNotice("Đã cập nhật mã QR thanh toán.");
    } catch {
      setError("Không thể lưu ảnh QR. Hãy kiểm tra quyền quản trị viên và migration 0017.");
      onNotice("Không thể lưu ảnh mã QR.");
    } finally {
      setSaving(false);
    }
  }

  async function removeQr() {
    setSaving(true);
    const { error: removeError } = await createClient().from("payment_qr_settings").update({ qr_image_data: null, file_name: null, updated_at: new Date().toISOString() }).eq("property_id", propertyId);
    setSaving(false);
    if (removeError) return onNotice("Không thể xóa mã QR.");
    setQrImage(null);
    setQrFileName(null);
    setError("");
    onNotice("Đã xóa mã QR thanh toán.");
  }

  async function saveQrInformation(values: PaymentQrFormValues) {
    setSaving(true);
    const { error: saveError } = await createClient().from("payment_qr_settings").upsert({
      property_id: propertyId,
      organization_id: organizationId,
      qr_image_data: qrImage,
      file_name: qrFileName,
      account_name: values.account_name?.trim() || null,
      bank_account: values.bank_account?.trim() || null,
      bank_name: values.bank_name?.trim() || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "property_id" });
    setSaving(false);
    if (saveError) {
      setError("Không thể lưu thông tin mã QR. Hãy kiểm tra migration 0017.");
      return onNotice("Không thể lưu thông tin mã QR.");
    }
    setError("");
    onNotice("Đã cập nhật thông tin mã QR thanh toán.");
  }

  return (
    <Card className="section-card admin-hub-card" title={<div><span>Quản lý mã QR thanh toán</span><Typography.Text type="secondary" className="card-title-note">Ảnh này được hiển thị cho thành viên khi thanh toán và đối soát</Typography.Text></div>}>
      {error && <Alert type="error" showIcon title={error} />}
      <div className="admin-qr-management">
        {loading ? <Skeleton.Image active className="payment-qr-skeleton" /> : qrImage ? <div className="payment-qr-frame"><Image src={qrImage} alt="Mã QR thanh toán" preview /></div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có mã QR thanh toán" />}
        <div className="admin-qr-copy">
          <input ref={inputRef} className="visually-hidden-file" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void saveQr(file); event.currentTarget.value = ""; }} />
          <Space wrap className="admin-qr-actions">
            <Button type="primary" icon={<UploadOutlined />} loading={saving} onClick={() => inputRef.current?.click()}>{qrImage ? "Thay ảnh QR" : "Tải ảnh QR lên"}</Button>
            {qrImage && <Popconfirm title="Xóa mã QR hiện tại?" okText="Xóa" cancelText="Hủy" onConfirm={() => void removeQr()}><Button danger icon={<DeleteOutlined />} loading={saving}>Xóa ảnh</Button></Popconfirm>}
          </Space>
          <Form form={form} layout="vertical" className="admin-qr-info" onFinish={(values) => void saveQrInformation(values)}>
            <Typography.Title level={4}>Thông tin nhận thanh toán</Typography.Title>
            <Form.Item name="account_name" label="Tên chủ tài khoản"><Input maxLength={160} placeholder="Ví dụ: NGUYEN VAN A" /></Form.Item>
            <Row gutter={12}>
              <Col xs={24} sm={12}><Form.Item name="bank_account" label="Số tài khoản"><Input inputMode="numeric" maxLength={80} /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="bank_name" label="Ngân hàng"><Input maxLength={120} placeholder="Ví dụ: Vietcombank" /></Form.Item></Col>
            </Row>
            <Button type="primary" htmlType="submit" loading={saving}>Lưu thông tin QR</Button>
          </Form>
          <Typography.Text type="secondary" className="admin-qr-hint">Ảnh hỗ trợ PNG, JPG hoặc WebP, tối đa 1,5 MB.</Typography.Text>
        </div>
      </div>
    </Card>
  );
}

type ReportRoom = {
  id: string;
  code: string;
  base_rent: number;
  rent_billing_cycle_months: number;
  rent_cycle_start_month: string;
};
type ReportAssignment = { room_id: string; member_id: string };
type ReportRentSettlement = { room_id: string; member_id: string; share_amount: number; is_settled: boolean };
type ReportRentItem = { key: string; roomId: string; roomCode: string; memberId: string; memberName: string; amount: number; paid: boolean };
type ReportActivityEvent = {
  id: number;
  actor_user_id: string | null;
  entity_type: string;
  action: "created" | "updated" | "deleted";
  details: Record<string, string | number | boolean | null>;
  occurred_at: string;
};
type ReportDueItem = { key: string; memberName: string; roomCode: string; kind: "Tiền phòng" | "Sinh hoạt"; amount: number };

function ReportKpi({ label, value, note, icon }: { label: string; value: number; note: string; icon: React.ReactNode }) {
  return <div className="report-kpi"><span className="report-kpi-icon">{icon}</span><span className="report-kpi-label">{label}</span><strong>{vnd.format(value)}</strong><small>{note}</small></div>;
}

function ReportAmountPanel({ title, note, total, paid, href }: { title: string; note: string; total: number; paid: number; href: string }) {
  const percent = total > 0 ? Math.round(paid / total * 100) : 0;
  return <section className="report-amount-panel">
    <div className="report-panel-heading"><div><h3>{title}</h3><p>{note}</p></div><a href={href}>Xem chi tiết</a></div>
    <strong className="report-panel-total">{vnd.format(total)}</strong>
    <div className="report-panel-meta"><span>Tiến độ thanh toán</span><b>{vnd.format(paid)} đã xác nhận</b></div>
    <Progress percent={percent} showInfo={false} strokeColor="var(--brand-600)" trailColor="var(--line)" />
    <div className="report-panel-foot"><span>Còn chưa đóng</span><b>{vnd.format(Math.max(total - paid, 0))}</b></div>
  </section>;
}

function reportActivityCopy(event: ReportActivityEvent, users: OrganizationUser[]) {
  const actor = users.find((user) => user.auth_user_id === event.actor_user_id)?.full_name
    ?? (event.actor_user_id ? "Thành viên cũ" : "Hệ thống");
  const member = users.find((user) => user.user_id === event.details.member_id)?.full_name ?? String(event.details.member_name || "thành viên");
  const room = event.details.room_code || "phòng";
  const amount = Number(event.details.amount);
  const amountText = Number.isFinite(amount) && event.details.amount != null ? vnd.format(amount) : "";
  const verb = event.action === "created" ? "thêm" : event.action === "deleted" ? "xóa" : "sửa";
  if (event.entity_type === "expenses") return { title: `${actor} ${verb} khoản ${event.details.category || "chi phí"}`, detail: amountText };
  if (event.entity_type === "rooms") return { title: `${actor} ${verb} phòng ${room}`, detail: amountText };
  if (event.entity_type === "room_rent_settlements") return {
    title: `${actor} ${event.details.is_settled === true ? "xác nhận" : event.details.previous_is_settled === true ? "bỏ xác nhận" : "cập nhật"} tiền phòng ${room} của ${member}`,
    detail: amountText,
  };
  if (event.entity_type === "household_member_settlements") return {
    title: `${actor} ${event.details.is_settled === true ? "xác nhận" : event.details.previous_is_settled === true ? "bỏ xác nhận" : "cập nhật"} sinh hoạt của ${member}`,
    detail: String(event.details.period || ""),
  };
  if (event.entity_type === "room_member_assignments") return {
    title: `${actor} ${event.action === "deleted" ? "chuyển" : "xếp"} ${member} ${event.action === "deleted" ? "khỏi" : "vào"} phòng ${room}`,
    detail: "",
  };
  return { title: `${actor} ${verb} hồ sơ ${event.details.member_name || member}`, detail: "" };
}

function downloadReportCsv(filename: string, rows: string[][]) {
  const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ReportView({ organizationId, propertyId, users, currentRole, currentMemberId, financialPeriod, periodStart, periodOptions, onPeriodChange }: {
  organizationId: string;
  propertyId: string;
  users: OrganizationUser[];
  currentRole: string;
  currentMemberId: string | null;
  periodOptions: { value: string; label: string }[];
  onPeriodChange: (value: string) => void;
} & PeriodProps) {
  const isAdmin = currentRole === "admin";
  const [rooms, setRooms] = useState<ReportRoom[]>([]);
  const [assignments, setAssignments] = useState<ReportAssignment[]>([]);
  const [rentSettlements, setRentSettlements] = useState<ReportRentSettlement[]>([]);
  const [roomLoading, setRoomLoading] = useState(true);
  const [roomError, setRoomError] = useState("");
  const [roomFilter, setRoomFilter] = useState("all");
  const [showAllDue, setShowAllDue] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyRows, setHistoryRows] = useState<ReportActivityEvent[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const { people, expenses, loading: costsLoading, error: costsError } = usePeopleCosts(organizationId, propertyId, users, financialPeriod);

  useEffect(() => {
    if (!organizationId || !propertyId) return;
    let active = true;
    async function loadRooms() {
      setRoomLoading(true);
      setRoomError("");
      const supabase = createClient();
      const assignmentQuery = supabase.from("room_member_assignments").select("room_id, member_id").eq("organization_id", organizationId);
      const settlementQuery = supabase.from("room_rent_settlements").select("room_id, member_id, share_amount, is_settled").eq("financial_period_id", financialPeriod?.id ?? "");
      const [roomResult, assignmentResult, settlementResult] = await Promise.all([
        supabase.from("rooms").select("id, code, base_rent, rent_billing_cycle_months, rent_cycle_start_month").eq("property_id", propertyId).order("code"),
        assignmentQuery,
        financialPeriod
          ? (!isAdmin && currentMemberId ? settlementQuery.eq("member_id", currentMemberId) : settlementQuery)
          : Promise.resolve({ data: [] as ReportRentSettlement[], error: null }),
      ]);
      if (!active) return;
      if (roomResult.error || assignmentResult.error || settlementResult.error) {
        setRoomError("Không tải được tiền phòng. Hãy kiểm tra kết nối và migration 0021.");
      }
      setRooms(((roomResult.data ?? []) as ReportRoom[]).map((room) => ({
        ...room,
        base_rent: Number(room.base_rent),
        rent_billing_cycle_months: Number(room.rent_billing_cycle_months || 1),
      })));
      setAssignments((assignmentResult.data ?? []) as ReportAssignment[]);
      setRentSettlements(((settlementResult.data ?? []) as ReportRentSettlement[]).map((item) => ({ ...item, share_amount: Number(item.share_amount) })));
      setRoomLoading(false);
    }
    void loadRooms();
    return () => { active = false; };
  }, [organizationId, propertyId, financialPeriod?.id, isAdmin, currentMemberId]);

  useEffect(() => {
    if (!isAdmin || !organizationId) return;
    let active = true;
    async function loadHistory() {
      setHistoryLoading(true);
      setHistoryError("");
      const pageSize = historyExpanded ? 10 : 3;
      const start = historyExpanded ? (historyPage - 1) * pageSize : 0;
      const { data, error, count } = await createClient().from("report_activity_events")
        .select("id, actor_user_id, entity_type, action, details, occurred_at", { count: "exact" })
        .eq("organization_id", organizationId)
        .or(`property_id.eq.${propertyId},property_id.is.null`)
        .order("occurred_at", { ascending: false })
        .order("id", { ascending: false })
        .range(start, start + pageSize - 1);
      if (!active) return;
      setHistoryRows((data ?? []) as ReportActivityEvent[]);
      setHistoryTotal(count ?? 0);
      setHistoryError(error ? "Chưa tải được lịch sử thao tác. Hãy chạy migration 0026_report_activity_log.sql." : "");
      setHistoryLoading(false);
    }
    void loadHistory();
    return () => { active = false; };
  }, [isAdmin, organizationId, propertyId, historyExpanded, historyPage]);

  const rentItems = useMemo(() => {
    const roomSettlements = new Map(rentSettlements.map((item) => [`${item.room_id}:${item.member_id}`, item]));
    const names = new Map(users.map((user) => [user.user_id, user.full_name]));
    return rooms.flatMap((room): ReportRentItem[] => {
      const isDue = rentCycleStatus(room.rent_cycle_start_month, room.rent_billing_cycle_months, periodStart).isDue;
      const members = isDue ? assignments.filter((assignment) => assignment.room_id === room.id) : [];
      const historicalMembers = rentSettlements.filter((settlement) => settlement.room_id === room.id && !members.some((member) => member.member_id === settlement.member_id));
      if (!members.length && !historicalMembers.length) return [];
      const share = members.length ? Math.round((room.base_rent * room.rent_billing_cycle_months / members.length) * 100) / 100 : 0;
      return [...members, ...historicalMembers.map((member) => ({ room_id: room.id, member_id: member.member_id }))].map((member) => {
        const settlement = roomSettlements.get(`${room.id}:${member.member_id}`);
        return {
          key: `${room.id}:${member.member_id}`,
          roomId: room.id,
          roomCode: room.code,
          memberId: member.member_id,
          memberName: names.get(member.member_id) ?? "Thành viên",
          amount: settlement?.share_amount ?? share,
          paid: settlement?.is_settled ?? false,
        };
      });
    });
  }, [assignments, periodStart, rentSettlements, rooms, users]);

  const selectedMemberIds = roomFilter === "all"
    ? null
    : new Set(assignments.filter((assignment) => assignment.room_id === roomFilter).map((assignment) => assignment.member_id));
  const scopedPeople = isAdmin
    ? people.filter((person) => !selectedMemberIds || selectedMemberIds.has(person.user_id))
    : people.filter((person) => person.user_id === currentMemberId);
  const scopedRent = rentItems.filter((item) => isAdmin
    ? roomFilter === "all" || item.roomId === roomFilter
    : item.memberId === currentMemberId);
  const rentTotal = scopedRent.reduce((sum, item) => sum + item.amount, 0);
  const rentPaid = scopedRent.filter((item) => item.paid).reduce((sum, item) => sum + item.amount, 0);
  const livingTotal = scopedPeople.reduce((sum, person) => sum + Math.max(person.balance, 0), 0);
  const livingPaid = scopedPeople.filter((person) => person.paid).reduce((sum, person) => sum + Math.max(person.balance, 0), 0);
  const totalDue = rentTotal + livingTotal;
  const totalPaid = rentPaid + livingPaid;
  const totalOpen = Math.max(totalDue - totalPaid, 0);
  const expenseTotal = roomFilter === "all" || !isAdmin
    ? expenses.reduce((sum, expense) => sum + expense.amount, 0)
    : expenses.reduce((sum, expense) => sum + expense.expense_member_participants
      .filter((participant) => selectedMemberIds?.has(participant.member_id))
      .reduce((allocated, participant) => allocated + participant.allocated_amount, 0), 0);
  const member = scopedPeople[0];
  const memberRoom = scopedRent.map((item) => item.roomCode).join(", ");
  const memberExpenseHref = `/people-costs?period=${encodeURIComponent(periodStart)}`;
  const roomHref = `/room?period=${encodeURIComponent(periodStart)}`;
  const dueItems: ReportDueItem[] = [
    ...scopedRent.filter((item) => !item.paid && item.amount > 0).map((item): ReportDueItem => ({
      key: `rent:${item.key}`, memberName: item.memberName, roomCode: item.roomCode, kind: "Tiền phòng", amount: item.amount,
    })),
    ...scopedPeople.filter((person) => !person.paid && person.balance > 0).map((person): ReportDueItem => ({
      key: `living:${person.user_id}`, memberName: person.full_name,
      roomCode: rooms.find((room) => assignments.some((assignment) => assignment.room_id === room.id && assignment.member_id === person.user_id))?.code ?? "—",
      kind: "Sinh hoạt", amount: person.balance,
    })),
  ].sort((a, b) => b.amount - a.amount);

  function exportReport() {
    const header = ["Kỳ", "Thành viên", "Phòng", "Loại tiền", "Số tiền phải đóng", "Trạng thái"];
    const rentRows = scopedRent.map((item) => [periodStart, item.memberName, item.roomCode, "Tiền phòng", String(item.amount), item.paid ? "Đã đóng" : "Chưa đóng"]);
    const livingRows = scopedPeople.filter((person) => person.balance > 0).map((person) => [periodStart, person.full_name,
      rooms.find((room) => assignments.some((assignment) => assignment.room_id === room.id && assignment.member_id === person.user_id))?.code ?? "",
      "Sinh hoạt", String(person.balance), person.paid ? "Đã đóng" : "Chưa đóng"]);
    downloadReportCsv(`bao-cao-${periodStart}${isAdmin ? "" : "-ca-nhan"}.csv`, [header, ...rentRows, ...livingRows]);
  }

  const historyCard = isAdmin && <Card className="report-section report-activity-card" title={<div><strong>{historyExpanded ? "Lịch sử thao tác" : "Thao tác gần đây"}</strong><small>Ghi nhận từ khi bật nhật ký; chỉ quản trị viên xem được</small></div>} extra={historyExpanded
    ? <Button type="link" onClick={() => { setHistoryExpanded(false); setHistoryPage(1); }}>Về tổng quan</Button>
    : <Button type="link" onClick={() => { setHistoryExpanded(true); setHistoryPage(1); }}>Xem tất cả</Button>}>
    {historyError && <Alert type="warning" showIcon title={historyError} />}
    {historyLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : !historyError && (historyRows.length ? <div className="report-activity-list">{historyRows.map((event) => {
      const copy = reportActivityCopy(event, users);
      return <div className="report-activity-row" key={event.id}><span className="report-activity-icon"><HistoryOutlined /></span><div><strong>{copy.title}</strong>{copy.detail && <small>{copy.detail}</small>}</div><time>{dayjs(event.occurred_at).format("DD/MM/YYYY HH:mm")}</time></div>;
    })}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có thao tác nào từ khi bật nhật ký" />)}
    {historyExpanded && !historyError && historyTotal > 10 && <div className="report-history-pagination"><Button disabled={historyPage <= 1 || historyLoading} onClick={() => setHistoryPage((page) => page - 1)}>Trước</Button><span>Trang {historyPage} / {Math.ceil(historyTotal / 10)}</span><Button disabled={historyPage * 10 >= historyTotal || historyLoading} onClick={() => setHistoryPage((page) => page + 1)}>Tiếp</Button></div>}
  </Card>;

  if (costsLoading || roomLoading) return <div className="report-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  return <div className="page-stack report-page">
    <div className="report-heading"><div><h2>{isAdmin ? "Tổng quan tài chính" : "Báo cáo của tôi"}</h2><p>{isAdmin ? "Tiền phòng, sinh hoạt và các khoản cần đối soát." : "Các khoản phải đóng và đối soát của bạn."}</p></div><Tag color="success">Kỳ tháng {financialPeriodShortLabel(periodStart)}</Tag></div>
    {!financialPeriod && <Alert type="warning" showIcon title={`Kỳ ${financialPeriodShortLabel(periodStart)} chưa được tạo. Các khoản chưa thể xác nhận thanh toán.`} />}
    {(roomError || costsError) && <Alert type="error" showIcon title={roomError || costsError} />}
    <Card className={`report-filter-card${isAdmin ? " report-filter-admin" : " report-filter-member"}`}><div className="report-filter-fields"><label>Kỳ tài chính<Select value={periodStart} options={periodOptions} onChange={onPeriodChange} /></label>{isAdmin && <label>Phòng<Select value={roomFilter} onChange={(value) => { setRoomFilter(value); setShowAllDue(false); }} options={[{ value: "all", label: "Tất cả phòng" }, ...rooms.map((room) => ({ value: room.id, label: room.code }))]} /></label>}</div><Button icon={<DownloadOutlined />} onClick={exportReport}>Xuất báo cáo</Button></Card>
    {historyExpanded && isAdmin ? historyCard : <>
      {!isAdmin && !member ? <Card className="report-section"><Empty description="Tài khoản chưa được liên kết với hồ sơ thành viên" /></Card> : <>
        <div className="report-kpi-grid">
          <ReportKpi label={isAdmin ? "Tổng phải đóng" : "Tổng phần của bạn"} value={totalDue} note="Tiền phòng + sinh hoạt" icon={<WalletOutlined />} />
          <ReportKpi label="Đã xác nhận đóng" value={totalPaid} note="Không phải số dư ngân hàng" icon={<CheckCircleFilled />} />
          <ReportKpi label={isAdmin ? "Còn chưa đóng" : "Còn phải đóng"} value={totalOpen} note={isAdmin ? `${dueItems.length} khoản cần đối soát` : "Phần tiền còn lại"} icon={<ClockCircleOutlined />} />
          <ReportKpi label={isAdmin ? "Chi phí sinh hoạt" : "Đã ứng hộ"} value={isAdmin ? expenseTotal : member?.advanced ?? 0} note={isAdmin ? `Kỳ ${financialPeriodShortLabel(periodStart)}` : "Đã trừ khi đối soát"} icon={isAdmin ? <FileTextOutlined /> : <BankOutlined />} />
        </div>
        <div className="report-amount-grid">
          <ReportAmountPanel title="Tiền phòng" note={isAdmin ? (roomFilter === "all" ? "Theo kỳ từng phòng" : rooms.find((room) => room.id === roomFilter)?.code ?? "Theo phòng") : memberRoom ? `${memberRoom} · theo chu kỳ` : "Chưa được xếp phòng"} total={rentTotal} paid={rentPaid} href={roomHref} />
          <ReportAmountPanel title="Sinh hoạt" note={`Kỳ tháng ${financialPeriodShortLabel(periodStart)}`} total={livingTotal} paid={livingPaid} href={memberExpenseHref} />
        </div>
        {isAdmin ? <Card className="report-section report-due-card" title={<div><strong>Khoản cần đối soát</strong><small>{dueItems.length} khoản chưa được xác nhận trong kỳ</small></div>} extra={dueItems.length > 4 && <Button type="link" onClick={() => setShowAllDue((value) => !value)}>{showAllDue ? "Thu gọn" : "Xem tất cả"}</Button>}>
          {dueItems.length ? <><div className="report-due-table"><table><thead><tr><th>Thành viên</th><th>Phòng</th><th>Loại tiền</th><th>Trạng thái</th><th>Số tiền</th></tr></thead><tbody>{(showAllDue ? dueItems : dueItems.slice(0, 4)).map((item) => <tr key={item.key}><td><Avatar size={30}>{item.memberName.slice(0, 1).toUpperCase()}</Avatar><strong>{item.memberName}</strong></td><td>{item.roomCode}</td><td>{item.kind}</td><td><Tag color="warning">Chưa đóng</Tag></td><td>{vnd.format(item.amount)}</td></tr>)}</tbody></table></div><div className="report-due-mobile">{(showAllDue ? dueItems : dueItems.slice(0, 4)).map((item) => <div key={item.key}><strong>{item.memberName}</strong><b>{vnd.format(item.amount)}</b><small>{item.roomCode} · {item.kind}</small><Tag color="warning">Chưa đóng</Tag></div>)}</div></> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có khoản nào cần đối soát" />}
        </Card> : <Card className="report-section report-member-detail" title={<div><strong>Chi tiết phần của bạn</strong><small>Phần chia {vnd.format(member?.allocated ?? 0)} − đã ứng {vnd.format(member?.advanced ?? 0)} = còn {vnd.format(Math.max(member?.balance ?? 0, 0))}</small></div>} extra={<a href={memberExpenseHref}>Xem khoản chi</a>}>
          <div><span>Điện, nước và các khoản chung</span><strong>{vnd.format(member?.allocated ?? 0)}</strong></div>
          <div><span>Bạn đã ứng hộ</span><strong>−{vnd.format(member?.advanced ?? 0)}</strong></div>
          <div><b>Còn phải đóng sinh hoạt</b><strong>{vnd.format(Math.max(member?.balance ?? 0, 0))}</strong></div>
        </Card>}
        {historyCard}
      </>}
    </>}
  </div>;
}

type MemberFormValues = { full_name: string; phone?: string; bank_account?: string; bank_name?: string };
type LinkFormValues = { account_identifier: string; role: "admin" | "member" };

export function MembersView({ users, currentUserEmail, onNotice, onChanged }: { users: OrganizationUser[]; currentUserEmail: string; onNotice: NoticeHandler; onChanged: () => void }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<OrganizationUser | null>(null);
  const [linkingUser, setLinkingUser] = useState<OrganizationUser | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<MemberFormValues>();
  const [linkForm] = Form.useForm<LinkFormValues>();
  const screens = Grid.useBreakpoint();
  const managedUsers = useMemo(() => chargeableMembers(users), [users]);

  useEffect(() => {
    if (!modalOpen) return;
    if (editingUser) {
      form.setFieldsValue({ full_name: editingUser.full_name, phone: editingUser.phone, bank_account: editingUser.bank_account, bank_name: editingUser.bank_name });
    } else {
      form.resetFields();
    }
  }, [editingUser, form, modalOpen]);

  function openAdd() {
    setEditingUser(null);
    setModalOpen(true);
  }

  function openEdit(user: OrganizationUser) {
    setEditingUser(user);
    setModalOpen(true);
  }

  function openLink(user: OrganizationUser) {
    setLinkingUser(user);
    linkForm.setFieldsValue({ account_identifier: "", role: "member" });
    setLinkModalOpen(true);
  }

  async function saveMember(values: MemberFormValues) {
    setSaving(true);
    const supabase = createClient();
    const { error } = editingUser
      ? await supabase.rpc("update_household_member", { target_member_id: editingUser.user_id, target_full_name: values.full_name, target_phone: values.phone ?? "", target_bank_account: values.bank_account ?? "", target_bank_name: values.bank_name ?? "" })
      : await supabase.rpc("create_household_member", { target_full_name: values.full_name, target_phone: values.phone ?? "", target_bank_account: values.bank_account ?? "", target_bank_name: values.bank_name ?? "" });
    setSaving(false);
    if (error) return onNotice(errorMessage(error, "Không thể lưu thành viên."));
    setModalOpen(false);
    onNotice(editingUser ? "Đã cập nhật thành viên." : "Đã tạo thành viên. Có thể xếp phòng và chia tiền ngay.");
    onChanged();
  }

  async function linkAccount(values: LinkFormValues) {
    if (!linkingUser) return;
    setSaving(true);
    const { error } = await createClient().rpc("link_household_member_account", { target_member_id: linkingUser.user_id, target_identifier: values.account_identifier, target_role: values.role });
    setSaving(false);
    if (error) return onNotice(errorMessage(error, error.message.includes("already linked") ? "Tài khoản này đã được gán cho thành viên khác." : "Không thể liên kết tài khoản."));
    setLinkModalOpen(false);
    onNotice(`Đã liên kết tài khoản với ${linkingUser.full_name}.`);
    onChanged();
  }

  async function unlinkAccount(user: OrganizationUser) {
    const { error } = await createClient().rpc("unlink_household_member_account", { target_member_id: user.user_id });
    if (error) return onNotice(errorMessage(error, "Không thể bỏ liên kết tài khoản."));
    onNotice(`Đã bỏ liên kết tài khoản của ${user.full_name}. Dữ liệu chi phí và phòng vẫn được giữ nguyên.`);
    onChanged();
  }

  async function deleteMember(user: OrganizationUser) {
    const { error } = await createClient().rpc("archive_household_member", { target_member_id: user.user_id });
    if (error) return onNotice(errorMessage(error, "Không thể xóa thành viên."));
    onNotice(`Đã xóa ${user.full_name} khỏi tổ chức.`);
    onChanged();
  }

  const columns: TableColumnsType<OrganizationUser> = [
    { title: "Thành viên", dataIndex: "full_name", render: (name: string, user) => <Space><Avatar>{name.slice(0, 1).toUpperCase()}</Avatar><div><Typography.Text strong>{name}</Typography.Text><Typography.Text type="secondary" className="cell-subtext">{user.is_linked ? user.email || "Tài khoản đã liên kết" : "Chưa liên kết tài khoản"}</Typography.Text></div></Space> },
    { title: "Tài khoản", width: 155, render: (_, user) => <Tag color={user.is_linked ? "success" : "warning"} icon={user.is_linked ? <LinkOutlined /> : undefined}>{user.is_linked ? (user.role === "admin" ? "Quản trị viên" : "Đã liên kết") : "Chưa liên kết"}</Tag> },
    { title: "Số điện thoại", dataIndex: "phone", width: 150, render: (value: string) => value || "—" },
    { title: "Ngân hàng", width: 200, render: (_, user) => user.bank_account ? <div><Typography.Text>{user.bank_account}</Typography.Text><Typography.Text type="secondary" className="cell-subtext">{user.bank_name}</Typography.Text></div> : "—" },
    { title: "Thao tác", width: 180, render: (_, user) => { const isCurrentUser = user.email === currentUserEmail; return <Space size={2}><Button type="text" icon={<EditOutlined />} onClick={() => openEdit(user)} />{user.is_linked ? <Popconfirm title="Bỏ liên kết tài khoản?" description="Dữ liệu thành viên vẫn được giữ nguyên." okText="Bỏ liên kết" cancelText="Hủy" disabled={isCurrentUser} onConfirm={() => void unlinkAccount(user)}><Button type="text" disabled={isCurrentUser} icon={<DisconnectOutlined />} /></Popconfirm> : <Button type="text" icon={<LinkOutlined />} onClick={() => openLink(user)}>Gán</Button>}<Popconfirm title="Ngừng sử dụng thành viên?" description="Hồ sơ sẽ ẩn nhưng lịch sử chi phí vẫn được giữ." okText="Xóa" cancelText="Hủy" okButtonProps={{ danger: true }} disabled={isCurrentUser} onConfirm={() => void deleteMember(user)}><Button type="text" danger disabled={isCurrentUser} icon={<DeleteOutlined />} /></Popconfirm></Space>; } },
  ];

  function memberActions(user: OrganizationUser, withLabels = false) {
    const isCurrentUser = user.email === currentUserEmail;
    return <Space size={4} wrap className="member-actions">
      <Button type="text" icon={<EditOutlined />} onClick={() => openEdit(user)}>{withLabels ? "Sửa" : null}</Button>
      {user.is_linked
        ? <Popconfirm title="Bỏ liên kết tài khoản?" description="Dữ liệu thành viên vẫn được giữ nguyên." okText="Bỏ liên kết" cancelText="Hủy" disabled={isCurrentUser} onConfirm={() => void unlinkAccount(user)}><Button type="text" disabled={isCurrentUser} icon={<DisconnectOutlined />}>{withLabels ? "Bỏ liên kết" : null}</Button></Popconfirm>
        : <Button type="text" icon={<LinkOutlined />} onClick={() => openLink(user)}>{withLabels ? "Gán" : "Gán"}</Button>}
      <Popconfirm title="Ngừng sử dụng thành viên?" description="Hồ sơ sẽ ẩn nhưng lịch sử chi phí vẫn được giữ." okText="Xóa" cancelText="Hủy" okButtonProps={{ danger: true }} disabled={isCurrentUser} onConfirm={() => void deleteMember(user)}><Button type="text" danger disabled={isCurrentUser} icon={<DeleteOutlined />}>{withLabels ? "Xóa" : null}</Button></Popconfirm>
    </Space>;
  }

  return (
    <div className="page-stack">
      <ViewSummary items={[
        { label: "Tổng thành viên", value: `${managedUsers.length} người`, note: "Có thể xếp phòng và chia phí", icon: <TeamOutlined /> },
        { label: "Đã liên kết", value: `${managedUsers.filter((user) => user.is_linked).length} người`, note: "Có tài khoản đăng nhập", icon: <LinkOutlined /> },
        { label: "Chờ liên kết", value: `${managedUsers.filter((user) => !user.is_linked).length} người`, note: "Đã dùng được trong nghiệp vụ", icon: <Avatar size={20}>M</Avatar> },
        { label: "Đã cập nhật ngân hàng", value: `${managedUsers.filter((user) => user.bank_account).length} người`, note: "Phục vụ đối soát", icon: <BankOutlined /> },
      ]} />
      <Card className="section-card member-management-card" title={<div><span>Quản lý thành viên</span><Typography.Text type="secondary" className="card-title-note">Tạo hồ sơ trước, gán tài khoản sau khi người đó đăng ký</Typography.Text></div>} extra={<Button type="primary" icon={<UserAddOutlined />} onClick={openAdd}>Thêm thành viên</Button>}>
        <Alert type="info" showIcon className="member-help" title="Thành viên chưa liên kết vẫn có thể được xếp phòng, chọn làm người thanh toán và tham gia chia chi phí." />
        {screens.md === false ? <div className="member-mobile-list">{users.map((user) => <Card size="small" className="member-mobile-card" key={user.user_id}>
          <Flex justify="space-between" align="start" gap={10}>
            <Space align="start"><Avatar>{user.full_name.slice(0, 1).toUpperCase()}</Avatar><div><Typography.Text strong>{user.full_name}</Typography.Text><Typography.Text type="secondary" className="cell-subtext">{user.is_linked ? user.email || "Tài khoản đã liên kết" : "Chưa liên kết tài khoản"}</Typography.Text></div></Space>
            <Tag color={user.is_linked ? "success" : "warning"}>{user.is_linked ? (user.role === "admin" ? "Quản trị viên" : "Đã liên kết") : "Chưa liên kết"}</Tag>
          </Flex>
          <div className="member-mobile-details"><span><Typography.Text type="secondary">Điện thoại</Typography.Text><Typography.Text>{user.phone || "—"}</Typography.Text></span><span><Typography.Text type="secondary">Ngân hàng</Typography.Text><Typography.Text>{user.bank_account ? `${user.bank_account} · ${user.bank_name}` : "—"}</Typography.Text></span></div>
          {memberActions(user, true)}
        </Card>)}</div> : <Table rowKey="user_id" columns={columns} dataSource={users} pagination={false} scroll={{ x: 850 }} locale={{ emptyText: <Empty description="Chưa có thành viên" /> }} />}
      </Card>

      <Modal title={editingUser ? "Chỉnh sửa thành viên" : "Thêm thành viên"} open={modalOpen} onCancel={() => setModalOpen(false)} footer={null} forceRender>
        <Form form={form} layout="vertical" onFinish={saveMember}>
          <Form.Item name="full_name" label="Tên hiển thị" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="phone" label="Số điện thoại"><Input /></Form.Item>
          <Row gutter={12}><Col xs={24} sm={12}><Form.Item name="bank_account" label="Số tài khoản"><Input /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="bank_name" label="Ngân hàng"><Input /></Form.Item></Col></Row>
          <Button type="primary" htmlType="submit" loading={saving} block>{editingUser ? "Lưu thay đổi" : "Thêm thành viên"}</Button>
        </Form>
      </Modal>
      <Modal title={`Gán tài khoản cho ${linkingUser?.full_name ?? "thành viên"}`} open={linkModalOpen} onCancel={() => setLinkModalOpen(false)} footer={null} forceRender>
        <Alert type="info" showIcon title="Người này cần đăng ký tài khoản trước. Việc gán không làm thay đổi dữ liệu phòng hoặc chi phí đã có." />
        <Form form={linkForm} layout="vertical" onFinish={linkAccount} className="link-account-form">
          <Form.Item name="account_identifier" label="Tên đăng nhập hoặc email đã đăng ký" rules={[{ required: true, message: "Nhập tài khoản cần gán" }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="role" label="Quyền truy cập" rules={[{ required: true }]}><Select options={[{ value: "member", label: "Thành viên" }, { value: "admin", label: "Quản trị viên" }]} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={saving} icon={<LinkOutlined />} block>Liên kết tài khoản</Button>
        </Form>
      </Modal>
    </div>
  );
}

function ViewSummary({ items }: { items: { label: string; value: string; note: string; icon: React.ReactNode; tone?: SummaryTone }[] }) {
  return <Row gutter={[16, 16]}>{items.map((item) => {
    const tone = item.tone ?? "neutral";
    return <Col xs={12} sm={12} xl={6} key={item.label} className="summary-col"><Card className={`summary-card summary-card-${tone}`}><Flex justify="space-between" align="flex-start"><Statistic title={item.label} value={item.value} /><span className={`metric-icon ${tone}`}>{item.icon}</span></Flex><Typography.Text type="secondary">{item.note}</Typography.Text></Card></Col>;
  })}</Row>;
}
