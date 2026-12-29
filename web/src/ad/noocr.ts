const no = async (): Promise<never> => { throw new Error('이 앱에는 글자 인식이 들어 있지 않아요'); };
export const localOcr = no, localOcrBatch = no, scoreDirections = no;
