"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { DocumentChecklist } from "./document-checklist";
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ChevronLeft,
  ChevronRight,
  LayoutList,
  Search,
  Table2,
} from "lucide-react";
import { toast } from "sonner";
import { EmployeeStatus, EmploymentType } from "@prisma/client";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatDateIN } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ATTENDANCE_CHIP_CONFIG,
  EMP_STATUS_CONFIG,
  EmployeeBarCard,
  EmployeeRowItem,
} from "@/components/hrm/employee-bar-card";
import { AddEmployeeWizard, HrmMastersData } from "@/components/hrm/add-employee-wizard";

export interface DirectoryPage {
  employees: EmployeeRowItem[];
  pagination: { total: number; totalPages: number };
}

export function EmployeesDirectory({
  initialData,
  masters,
  canCreate,
  canEdit,
  onNavigateTab,
}: {
  initialData?: DirectoryPage;
  masters: HrmMastersData;
  canCreate: boolean;
  canEdit: boolean;
  onNavigateTab: (tab: string) => void;
}) {
  const [viewMode, setViewMode] = useState<"bar" | "table">("bar");
  const [loading, setLoading] = useState(!initialData);
  const [employees, setEmployees] = useState<EmployeeRowItem[]>(initialData?.employees ?? []);
  const [total, setTotal] = useState(initialData?.pagination.total ?? 0);
  const [totalPages, setTotalPages] = useState(initialData?.pagination.totalPages ?? 1);

  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState("");
  const [failed, setFailed] = useState(false);
  const [departmentId, setDepartmentId] = useState("");
  const [status, setStatus] = useState<EmployeeStatus | "ALL">("ALL");
  const [workLocationId, setWorkLocationId] = useState("");
  const [employmentType, setEmploymentType] = useState<EmploymentType | "ALL">("ALL");
  const [sortBy, setSortBy] = useState<"empCode" | "fullName" | "joiningDate" | "department">(
    "empCode"
  );
  const [page, setPage] = useState(1);

  const request = useRef<AbortController | null>(null);
  const fetchEmployees = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "10",
        sortBy,
        status,
        employmentType,
      });
      if (search.trim()) qs.set("search", search.trim());
      if (branch) qs.set("orgBranchId",branch);
      if (departmentId) qs.set("departmentId", departmentId);
      if (workLocationId) qs.set("workLocationId", workLocationId);

      const res = await fetch(`/api/hrm/employees?${qs.toString()}`, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error("Directory unavailable");
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (page > (data.pagination?.totalPages ?? 1)) {
        setPage(data.pagination?.totalPages ?? 1);
        return;
      }
      setEmployees(data.employees ?? []);
      setTotal(data.pagination?.total ?? 0);
      setTotalPages(data.pagination?.totalPages ?? 1);
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        setEmployees([]);
        setTotal(0);
        setTotalPages(1);
        toast.error("Could not refresh the employee list.");
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [page, sortBy, status, employmentType, search, departmentId, workLocationId, branch]);

  const initialFetch = useRef(initialData ? fetchEmployees : null);
  const previousSearch = useRef(search);
  useEffect(() => {
    const typing = previousSearch.current !== search;
    previousSearch.current = search;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (initialFetch.current !== fetchEmployees) {
      initialFetch.current = null;
      if (typing) timer = setTimeout(fetchEmployees, 180);
      else void fetchEmployees();
    }
    return () => {
      clearTimeout(timer);
      request.current?.abort();
    };
  }, [fetchEmployees, search]);

  useHrmLiveRefresh(() => void fetchEmployees(), { ignoreSource: "employees" });


  function handleQuickAction(action: "attendance" | "leave", emp: EmployeeRowItem) {
    toast.info(`Opening ${action === "attendance" ? "Attendance" : "Leave"} for ${emp.fullName}`);
    onNavigateTab(action === "attendance" ? "attendance" : "leave");
  }

  const columns = useMemo<ColumnDef<EmployeeRowItem>[]>(
    () => [
      {
        accessorKey: "empCode",
        header: "Emp ID",
        cell: ({ row }) => (
          <Link
            href={`/hrm/employees/${row.original.id}`}
            className="font-mono text-xs font-semibold text-amber-700 hover:underline"
          >
            {row.original.empCode}
          </Link>
        ),
      },
      {
        accessorKey: "fullName",
        header: "Employee",
        cell: ({ row }) => (
          <Link href={`/hrm/employees/${row.original.id}`} className="block">
            <p className="font-medium text-slate-900 hover:text-amber-700">
              {row.original.fullName}
            </p>
            <p className="text-xs text-slate-500">{row.original.designation}</p>
          </Link>
        ),
      },
      {
        header: "Department",
        cell: ({ row }) => row.original.department?.name ?? "—",
      },
      {
        header: "Branch",
        cell: ({ row }) => row.original.branch ?? "—",
      },
      {
        header: "Location",
        cell: ({ row }) => row.original.workLocation?.name ?? "—",
      },
      {
        header: "Manager",
        cell: ({ row }) => row.original.reportingManager?.fullName ?? "Top Management",
      },
      {
        header: "Status",
        cell: ({ row }) => {
          const info = EMP_STATUS_CONFIG[row.original.status];
          return <Badge variant={info.variant}>{info.label}</Badge>;
        },
      },
      {
        header: "Today",
        cell: ({ row }) => {
          const att = ATTENDANCE_CHIP_CONFIG[row.original.todayAttendance.status];
          return <Badge variant={att.variant}>{att.label}</Badge>;
        },
      },
      {
        header: "Joined",
        cell: ({ row }) => (
          <span className="text-xs text-slate-500">
            {formatDateIN(row.original.joiningDate)}
          </span>
        ),
      },
    ],
    []
  );

  const table = useReactTable({
    data: employees,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-4">
      {canCreate && <DocumentChecklist masters={masters} refresh={fetchEmployees} />}
      {/* Toolbar: search, filters, view toggle, Add Employee */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by name, code, designation, phone..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              <Button
                type="button"
                size="sm"
                variant={viewMode === "bar" ? "default" : "ghost"}
                onClick={() => setViewMode("bar")}
                className="h-7 px-2.5 text-xs"
              >
                <LayoutList className="h-3.5 w-3.5" /> Bar View
              </Button>
              <Button
                type="button"
                size="sm"
                variant={viewMode === "table" ? "default" : "ghost"}
                onClick={() => setViewMode("table")}
                className="h-7 px-2.5 text-xs"
              >
                <Table2 className="h-3.5 w-3.5" /> Table
              </Button>
            </div>

            {canCreate && (
              <AddEmployeeWizard masters={masters} onCreated={() => { emitHrmLiveUpdate("employees"); void fetchEmployees(); }} />
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <Select aria-label="Branch" value={branch} onChange={e=>{setBranch(e.target.value); setPage(1)}}>
            <option value="">All Branches</option>
            {masters.branches?.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select
            aria-label="Employee department" value={departmentId}
            onChange={(e) => {
              setDepartmentId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Departments</option>
            {masters.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Employee status" value={status}
            onChange={(e) => {
              setStatus(e.target.value as EmployeeStatus | "ALL");
              setPage(1);
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="ON_PROBATION">On Probation</option>
            <option value="ON_LEAVE">On Leave</option>
            <option value="NOTICE_PERIOD">Notice Period</option>
            <option value="EXITED">Exited</option>
          </Select>

          <Select
            aria-label="Employee location" value={workLocationId}
            onChange={(e) => {
              setWorkLocationId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Locations</option>
            {(masters.directoryLocations ?? masters.workLocations).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}{"isActive" in w && !w.isActive ? " (inactive)" : ""}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Employee type" value={employmentType}
            onChange={(e) => {
              setEmploymentType(e.target.value as EmploymentType | "ALL");
              setPage(1);
            }}
          >
            <option value="ALL">All Types</option>
            <option value="PERMANENT">Permanent</option>
            <option value="CONTRACT">Contract</option>
            <option value="TRAINEE">Trainee</option>
          </Select>

          <Select
            aria-label="Employee sort" value={sortBy}
            onChange={(e) => {setSortBy(e.target.value as typeof sortBy); setPage(1)}}
          >
            <option value="empCode">Sort: Emp Code</option>
            <option value="fullName">Sort: Name</option>
            <option value="joiningDate">Sort: Joining Date</option>
            <option value="department">Sort: Department</option>
          </Select>
        </div>
      </div>

      {/* Employee List */}
      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-20 w-full animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : failed ? <div role="alert">Employee directory unavailable. <Button onClick={() => void fetchEmployees()}>Retry</Button></div> : employees.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No employees match your filters.</p>
          <p className="text-xs text-slate-500 mt-1">
            Try clearing search or filter criteria.
          </p>
        </div>
      ) : viewMode === "bar" ? (
        <div className="space-y-2.5">
          {employees.map((emp) => (
            <EmployeeBarCard
              key={emp.id}
              employee={emp}
              canEdit={canEdit}
              onQuickAction={handleQuickAction}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((header) => (
                    <TableHead key={header.id}>
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-slate-500 px-1">
        <span>
          Showing page {page} of {totalPages} ({total} total {total === 1 ? "employee" : "employees"})
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="h-4 w-4" /> Prev
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
