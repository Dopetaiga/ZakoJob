import 'misans/lib/Normal/MiSansVF.min.css';
import '../../docs/design/tokens.css';
import './setup.css';
import { mountSetupPage } from './setup-page.ts';

const root = document.getElementById('setup-app');
if (root) {
  mountSetupPage(root, import.meta.env.MODE);
}
