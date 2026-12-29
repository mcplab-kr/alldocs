import { t as tx } from '../i18n';
const no = async (): Promise<never> => { throw new Error(tx('이 앱에는 글자 인식이 들어 있지 않아요', 'This app has no text recognition')); };
export const localOcr = no, localOcrBatch = no, scoreDirections = no;
