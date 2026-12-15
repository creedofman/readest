import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import UserInfo from '@/app/user/components/UserInfo';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/components/UserAvatar', () => ({ default: () => null }));

const renderInfo = () =>
  render(
    <UserInfo
      userFullName='Ada'
      userEmail='ada@example.com'
      planDetails={{ name: 'Free', color: 'bg-gray-100' } as never}
    />,
  );

describe('UserInfo plan pill', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('shows the plan pill by default', () => {
    renderInfo();
    expect(screen.getByText('Free')).toBeTruthy();
  });

  it('hides the plan pill when self-hosted', () => {
    vi.stubEnv('NEXT_PUBLIC_SELF_HOSTED', 'true');
    renderInfo();
    expect(screen.queryByText('Free')).toBeNull();
  });
});
