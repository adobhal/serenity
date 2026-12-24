import React, { useEffect, useRef, useState } from 'react';
import { Typography } from 'antd';
import { ApiClientError, api, setCsrfToken } from '@whrep/api-client';

interface GoogleCredentialResponse {
  credential: string;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: GoogleCredentialResponse) => void;
            hosted_domain?: string;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: { theme?: string; size?: string; width?: number },
          ) => void;
        };
      };
    };
  }
}

export function GoogleStaffSignIn({
  clientId,
  hostedDomain,
  onSuccess,
  onError,
}: {
  clientId?: string;
  hostedDomain?: string;
  onSuccess: () => void;
  onError: (message: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;
  const [scriptFailed, setScriptFailed] = useState(false);

  useEffect(() => {
    if (!clientId || !containerRef.current) return;

    let cancelled = false;

    const mountButton = () => {
      if (cancelled || !containerRef.current || !window.google) return;
      containerRef.current.innerHTML = '';
      window.google.accounts.id.initialize({
        client_id: clientId,
        hosted_domain: hostedDomain || undefined,
        callback: async (response) => {
          try {
            const res = await api.post<{ ok: boolean; csrf_token?: string }>(
              '/auth/google',
              { id_token: response.credential },
              { 'X-App-Surface': 'staff' },
            );
            if (res.csrf_token) setCsrfToken(res.csrf_token);
            onSuccessRef.current();
          } catch (err) {
            onErrorRef.current(
              err instanceof ApiClientError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : 'Google sign-in failed.',
            );
          }
        },
      });
      window.google.accounts.id.renderButton(containerRef.current, {
        theme: 'outline',
        size: 'large',
        width: 360,
      });
    };

    const existing = document.querySelector('script[data-whrep-gis="1"]');
    if (existing && window.google) {
      mountButton();
      return () => {
        cancelled = true;
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.whrepGis = '1';
    script.onload = mountButton;
    script.onerror = () => setScriptFailed(true);
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [clientId, hostedDomain]);

  if (!clientId) {
    return (
      <Typography.Paragraph className="whrep-auth-sso-note">
        Google sign-in is not configured in this environment. Use your work email and password.
      </Typography.Paragraph>
    );
  }

  if (scriptFailed) {
    return (
      <Typography.Paragraph type="danger" className="whrep-auth-sso-error">
        Could not load Google Identity Services. Check network or ad blockers.
      </Typography.Paragraph>
    );
  }

  return <div ref={containerRef} className="whrep-google-sso-mount" />;
}