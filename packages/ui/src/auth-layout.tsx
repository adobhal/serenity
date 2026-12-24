import React from 'react';
import { Typography } from 'antd';
import { WhrepLogo } from './brand-logo.js';

export function AuthScreen({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="whrep-auth-screen">
      <aside className="whrep-auth-panel">
        <WhrepLogo height={40} variant="onDark" />
        <div className="whrep-auth-panel-copy">
          <p className="whrep-auth-kicker">3PL · California and North Carolina</p>
          <h1>Fulfillment from both coasts, run by operators.</h1>
          <p>Ontario, CA and Kernersville, NC. When you need someone, you get a person who has run the floor.</p>
        </div>
        <p className="whrep-auth-panel-foot">Warehouse Republic Operations</p>
      </aside>
      <main className="whrep-auth-main">
        <div className="whrep-auth-layout">
          <div className="whrep-auth-brand-mobile">
            <WhrepLogo height={40} />
          </div>
          <Typography.Text className="whrep-auth-eyebrow">{eyebrow}</Typography.Text>
          <Typography.Title level={3} className="whrep-auth-title">
            {title}
          </Typography.Title>
          {children}
        </div>
      </main>
    </div>
  );
}