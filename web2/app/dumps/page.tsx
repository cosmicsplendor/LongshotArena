import type { Metadata } from 'next';
import { DumpsView } from '@/components/dumps-view';

export const metadata: Metadata = {
  title: 'Result dumps — Longshot Arena',
};

export default function DumpsPage() {
  return <DumpsView />;
}
