import { redirect } from 'next/navigation';

/** «حسابات العيادات» was removed from the dashboard; an old link lands on «حسابات الموظفين». */
export default function ClinicRevenuePage() {
  redirect('/finance');
}
