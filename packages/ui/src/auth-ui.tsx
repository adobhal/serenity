import React, { createContext, useContext, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Descriptions, Form, Input, Result, Space, Spin, Tag, Typography, message } from 'antd';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api, setCsrfToken, type AuthMeResponse } from '@whrep/api-client';
import { checkPasswordPolicy, type PermissionCode } from '@whrep/contracts';
import { AuthScreen } from './auth-layout.js';

export interface AuthContextValue {
  me: AuthMeResponse | null;
  isLoading: boolean;
  hasPermission: (code: PermissionCode | string) => boolean;
  hasAnyPermission: (...codes: (PermissionCode | string)[]) => boolean;
  refresh: () => Promise<AuthMeResponse | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const { data, isLoading, refetch } = useQuery<AuthMeResponse | null>({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        const res = await api.get<AuthMeResponse>('/auth/me');
        setCsrfToken(res.csrf_token);
        return res;
      } catch {
        setCsrfToken(null);
        return null;
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  const value = useMemo<AuthContextValue>(() => {
    const perms = new Set(data?.permissions ?? []);
    return {
      me: data ?? null,
      isLoading,
      hasPermission: (code) => perms.has(code),
      hasAnyPermission: (...codes) => codes.some((c) => perms.has(c)),
      refresh: async () => {
        const result = await refetch();
        return result.data ?? null;
      },
      logout: async () => {
        try {
          await api.post('/auth/logout');
        } finally {
          setCsrfToken(null);
          queryClient.clear();
          await refetch();
        }
      },
    };
  }, [data, isLoading, queryClient, refetch]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Test double for component tests — do not use in production routes. */
export function TestAuthProvider({
  children,
  me = null,
  isLoading = false,
  permissions,
}: {
  children: React.ReactNode;
  me?: AuthMeResponse | null;
  isLoading?: boolean;
  /** When set, overrides `me.permissions` for hasPermission checks. */
  permissions?: string[];
}) {
  const permSet = useMemo(() => new Set(permissions ?? me?.permissions ?? []), [permissions, me]);
  const value = useMemo<AuthContextValue>(
    () => ({
      me: me ?? null,
      isLoading,
      hasPermission: (code) => permSet.has(code),
      hasAnyPermission: (...codes) => codes.some((c) => permSet.has(c)),
      refresh: async () => me ?? null,
      logout: async () => {},
    }),
    [isLoading, me, permSet],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function StatusTag({ status }: { status: string }) {
  const colorMap: Record<string, string> = {
    Open: 'blue',
    Pending: 'orange',
    Closed: 'green',
    Shipped: 'green',
    Complete: 'green',
    Canceled: 'red',
    active: 'green',
    inactive: 'default',
    none: 'default',
    pending: 'orange',
    pushed: 'green',
    failed: 'red',
    classified: 'green',
    unclassified: 'gold',
    dead_letter: 'red',
  };
  return <Tag color={colorMap[status] ?? 'default'}>{status}</Tag>;
}

export function ForbiddenPage() {
  const navigate = useNavigate();
  return (
    <Result
      status="403"
      title="403 — Access Denied"
      subTitle="Your profile does not have permission to open this page."
      extra={
        <Button type="primary" onClick={() => navigate('/')}>
          Go Home
        </Button>
      }
    />
  );
}

export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <Result
      status="404"
      title="404 — Page Not Found"
      subTitle="The page you requested does not exist."
      extra={
        <Button type="primary" onClick={() => navigate('/')}>
          Go Home
        </Button>
      }
    />
  );
}

export function ProtectedRoute({
  permission,
  anyPermissions,
  userType,
  children,
}: {
  permission: PermissionCode;
  anyPermissions?: readonly PermissionCode[];
  userType: 'staff' | 'customer';
  children: React.ReactNode;
}) {
  const { me, isLoading, hasPermission } = useAuth();
  if (isLoading) {
    return (
      <div className="whrep-loading-center">
        <Spin size="large" />
      </div>
    );
  }
  if (!me) {
    return <Navigate to="/login" replace />;
  }
  const allowed =
    anyPermissions && anyPermissions.length > 0
      ? anyPermissions.some((p) => hasPermission(p))
      : hasPermission(permission);
  if (me.user.user_type !== userType || !allowed) {
    return <ForbiddenPage />;
  }
  return <>{children}</>;
}

export function PasswordPolicyChecklist({ password }: { password: string }) {
  const check = checkPasswordPolicy(password);
  return (
    <Space direction="vertical" size={2} className="whrep-password-checklist">
      <Typography.Text type={check.minLength ? 'success' : 'secondary'}>
        {check.minLength ? '✓' : '○'} At least 10 characters
      </Typography.Text>
      <Typography.Text type={check.notAllNumeric ? 'success' : 'secondary'}>
        {check.notAllNumeric ? '✓' : '○'} Not entirely numeric
      </Typography.Text>
      <Typography.Text type={check.notCommon ? 'success' : 'secondary'}>
        {check.notCommon ? '✓' : '○'} Not a common password
      </Typography.Text>
    </Space>
  );
}

export function AccountPage() {
  const { me } = useAuth();
  const [form] = Form.useForm();
  const newPassword = Form.useWatch('new_password', form) ?? '';
  const policy = checkPasswordPolicy(newPassword);

  const onFinish = async (values: { current_password: string; new_password: string }) => {
    try {
      await api.post('/auth/password/change', values);
      message.success('Password updated successfully.');
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to change password.');
    }
  };

  return (
    <Space direction="vertical" size="large" className="whrep-account-page">
      <Card title="My Account">
        <Descriptions column={1} size="small">
          <Descriptions.Item label="Name">{me?.user.full_name}</Descriptions.Item>
          <Descriptions.Item label="Email">{me?.user.email}</Descriptions.Item>
          <Descriptions.Item label="Profile">{me?.profile.name}</Descriptions.Item>
          {me?.tenant && <Descriptions.Item label="Customer">{me.tenant.name}</Descriptions.Item>}
        </Descriptions>
      </Card>
      <Card title="Change Password">
        <Form form={form} layout="vertical" onFinish={onFinish}>
          <Form.Item name="current_password" label="Current Password" rules={[{ required: true }]}>
            <Input.Password />
          </Form.Item>
          <Form.Item name="new_password" label="New Password" rules={[{ required: true }]}>
            <Input.Password />
          </Form.Item>
          <PasswordPolicyChecklist password={newPassword} />
          <Button type="primary" htmlType="submit" disabled={!policy.valid}>
            Update Password
          </Button>
        </Form>
      </Card>
    </Space>
  );
}

export function ForgotPasswordPage() {
  const [submitted, setSubmitted] = React.useState(false);
  const navigate = useNavigate();

  const onFinish = async (values: { email: string }) => {
    try {
      await api.post('/auth/password/forgot', values);
      setSubmitted(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  return (
    <AuthScreen eyebrow="Account recovery" title="Reset password">
      {submitted ? (
        <Space direction="vertical" size="middle">
          <Typography.Paragraph>
            If an active account exists for that email, a single-use reset link (valid for 1 hour)
            has been sent.
          </Typography.Paragraph>
          <Button onClick={() => navigate('/login')}>Back to login</Button>
        </Space>
      ) : (
        <Form className="whrep-auth-form" layout="vertical" onFinish={onFinish}>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}>
            <Input autoComplete="email" size="large" />
          </Form.Item>
          <Space>
            <Button type="primary" htmlType="submit">
              Send reset link
            </Button>
            <Button onClick={() => navigate('/login')}>Back to login</Button>
          </Space>
        </Form>
      )}
    </AuthScreen>
  );
}

export function TokenPasswordSetupPage({ mode }: { mode: 'invite' | 'reset' }) {
  const [searchParams] = useSearchParams();
  const opaqueToken = searchParams.get('t') ?? '';
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const password = Form.useWatch('password', form) ?? '';
  const policy = checkPasswordPolicy(password);

  const onFinish = async (values: { password: string }) => {
    try {
      const endpoint = mode === 'invite' ? '/auth/invite/accept' : '/auth/password/reset';
      if (!opaqueToken) {
        message.error('This link is invalid or has expired.');
        return;
      }
      await api.post(endpoint, { token: opaqueToken, password: values.password });
      message.success('Password set successfully. Please sign in.');
      navigate('/login');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Invalid or expired link.');
    }
  };

  return (
    <AuthScreen
      eyebrow={mode === 'invite' ? 'Welcome' : 'Account recovery'}
      title={mode === 'invite' ? 'Accept invitation' : 'Set a new password'}
    >
      <Form className="whrep-auth-form" form={form} layout="vertical" onFinish={onFinish}>
        <Form.Item name="password" label="New password" rules={[{ required: true }]}>
          <Input.Password size="large" />
        </Form.Item>
        <PasswordPolicyChecklist password={password} />
        <Button type="primary" htmlType="submit" disabled={!policy.valid} block size="large">
          {mode === 'invite' ? 'Activate account' : 'Reset password'}
        </Button>
      </Form>
    </AuthScreen>
  );
}
