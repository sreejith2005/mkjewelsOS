// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UserProfile } from '@/types';
const access = vi.hoisted(() => ({ delete: false, manage: true }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ access: { permissions: { 'users.manage': access.manage, 'users.delete': access.delete } } }) }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@jewelos/api-client', () => ({ supabase: { rpc } }));
vi.mock('@jewelos/api-client/client', () => ({ getSupabase: () => ({ rpc: () => Promise.resolve({ data: [], error: null }) }) }));
const setRole = vi.hoisted(() => vi.fn());
vi.mock('@jewelos/data/users/customRoles', () => ({ setUserCustomRole: setRole }));
import { AddUserForm, EditUser } from './UserManagementPage';
const employee: UserProfile = {
 id:'person',auth_user_id:'auth',tenant_id:'tenant',branch_id:'branch',department_id:'department',employee_name:'Synthetic employee',employee_code:'TEST',email:'employee@example.in',user_role:'staff',account_status:'active',working_status:'active',is_login_enabled:true,week_off:[],
 buddy_id:null,secondary_buddy_id:null,reports_to_user_id:null,designation_id:null,first_name:null,last_name:null,username:null,personal_email:null,official_email:null,personal_mobile:null,removed_at:null,removed_by:null,official_mobile:null,created_at:null,updated_at:null,created_by:null,updated_by:null,
};
const data = { profiles:[employee], branches:[], departments:[], dropdowns:[] };
afterEach(() => { cleanup(); access.delete=false; access.manage=true; });
it('offers Delete user to an HR user explicitly granted the delete permission', () => {
 access.delete=true;
 render(<EditUser user={employee} data={data} superAdmin={false} onClose={() => {}} onSaved={async () => {}} />);
 expect(screen.getByRole('button',{name:'Delete user'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Set password'})).toBeNull();
});
it('hides Delete user when the permission is denied', () => {
 render(<EditUser user={employee} data={data} superAdmin={false} onClose={() => {}} onSaved={async () => {}} />);
 expect(screen.queryByRole('button',{name:'Delete user'})).toBeNull();
});
it('keeps a delete-only account from editing profile fields', () => {
 access.delete=true; access.manage=false;
 render(<EditUser user={employee} data={data} superAdmin={false} onClose={() => {}} onSaved={async () => {}} />);
 expect(screen.getByRole('button',{name:'Delete user'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Save user'})).toBeNull();
 expect(screen.getByLabelText('Employee name').closest('fieldset')?.disabled).toBe(true);
});
it('accepts .in personal and official emails in the real Add user form', () => {
 render(<AddUserForm data={data} role="hr" onClose={() => {}} onDone={async () => {}} />);
 for (const label of ['Personal email','Official email']) {
  const field=screen.getByLabelText(label);
  fireEvent.change(field,{target:{value:'employee@example.in'}});
  expect(field).toBeInstanceOf(HTMLInputElement);
  if (!(field instanceof HTMLInputElement)) throw new Error('Expected an email input');
  expect(field.checkValidity()).toBe(true);
 }
});
it('explains and focuses missing fields instead of silently blocking submission', () => {
 render(<AddUserForm data={data} role="hr" onClose={() => {}} onDone={async () => {}} />);
 const field=screen.getByLabelText('First name');
 fireEvent.invalid(field);
 // Missing fields are listed and focused in form order: where they work comes first.
 expect(screen.getByText(/Complete the required fields: Branch, Department, First name/)).toBeTruthy();
 expect(document.activeElement).toBe(screen.getByLabelText('Branch'));
 expect(field.getAttribute('aria-invalid')).toBe('true');
 fireEvent.change(field,{target:{value:'Employee'}});
 fireEvent.input(field);
 expect(field.getAttribute('aria-invalid')).toBeNull();
});
it('carries Section access as a tab of the employee editor and keeps the details form', () => {
 render(<EditUser user={employee} data={data} superAdmin={false} onClose={() => {}} onSaved={async () => {}} sectionAccess={<p>Section editor</p>} />);
 expect(screen.getByRole('tab',{name:'Employee details'}).getAttribute('aria-selected')).toBe('true');
 expect(screen.queryByText('Section editor')).toBeNull();
 fireEvent.click(screen.getByRole('tab',{name:'Section access'}));
 expect(screen.getByText('Section editor')).toBeTruthy();
 fireEvent.click(screen.getByRole('tab',{name:'Employee details'}));
 expect(screen.getByRole('button',{name:'Save user'})).toBeTruthy();
});
it('shows no editor tabs without section administration', () => {
 render(<EditUser user={employee} data={data} superAdmin={false} onClose={() => {}} onSaved={async () => {}} />);
 expect(screen.queryByRole('tab',{name:'Section access'})).toBeNull();
});
it('shows every contact field, empty ones too, and sends an email only when it changed', async () => {
 rpc.mockResolvedValue({ error: null });
 const onSaved = vi.fn(async () => {});
 render(<EditUser user={{ ...employee, official_mobile:'9820011111', official_email:'asha@mkjewels.in', username:'asha' }} data={data} superAdmin={false} onClose={() => {}} onSaved={onSaved} />);
 expect((screen.getByLabelText('Official mobile') as HTMLInputElement).value).toBe('9820011111');
 expect((screen.getByLabelText('Official email') as HTMLInputElement).value).toBe('asha@mkjewels.in');
 expect((screen.getByLabelText('Personal email') as HTMLInputElement).value).toBe('');
 expect(screen.getByText('asha')).toBeTruthy();
 fireEvent.change(screen.getByLabelText('Personal email'), { target:{ value:'asha@example.in' } });
 fireEvent.click(screen.getByRole('button',{name:'Save user'}));
 await waitFor(() => expect(onSaved).toHaveBeenCalled());
 const changes = (rpc.mock.calls.at(-1)?.[1] as { p_changes: Record<string, unknown> }).p_changes;
 expect(changes).toMatchObject({ personal_email:'asha@example.in', official_mobile:'9820011111' });
 expect('official_email' in changes).toBe(false);
});
const customRoles = { roles:[{ id:'mis', name:'MIS', baseRole:'staff' as const, canGive:true }, { id:'boss', name:'Boss', baseRole:'manager' as const, canGive:false }], people:{} };
it('gives a role the company made after saving the details, and takes it away again', async () => {
 rpc.mockResolvedValue({ data:null, error:null });
 const { unmount } = render(<EditUser user={employee} data={{ ...data, customRoles }} superAdmin onClose={() => {}} onSaved={async () => {}} />);
 fireEvent.change(screen.getByLabelText('System role'),{target:{value:'custom:mis'}});
 fireEvent.click(screen.getByRole('button',{name:'Save user'}));
 await waitFor(() => expect(setRole).toHaveBeenCalledWith('person','mis'));
 expect(rpc.mock.calls.at(-1)![1].p_changes).not.toHaveProperty('user_role');
 unmount(); setRole.mockClear();
 render(<EditUser user={employee} data={{ ...data, customRoles:{ ...customRoles, people:{ person:'mis' } } }} superAdmin onClose={() => {}} onSaved={async () => {}} />);
 fireEvent.change(screen.getByLabelText('System role'),{target:{value:'staff'}});
 fireEvent.click(screen.getByRole('button',{name:'Save user'}));
 await waitFor(() => expect(setRole).toHaveBeenCalledWith('person',null));
});
it('offers in Add user only the roles this person may give', () => {
 render(<AddUserForm data={{ ...data, customRoles }} role="hr" onClose={() => {}} onDone={async () => {}} />);
 const choices=[...screen.getByLabelText<HTMLSelectElement>('System role').options].map((option) => option.text);
 expect(choices).toContain('MIS'); expect(choices).not.toContain('Boss');
});
