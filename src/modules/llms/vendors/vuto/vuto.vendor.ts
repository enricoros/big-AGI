import type { IModelVendor } from '../IModelVendor';
import type { OpenAIAccessSchema } from '../../server/openai/openai.access';

import { ModelVendorOpenAI } from '../openai/openai.vendor';


interface DVutoServiceSettings {
  vutoKey: string;
}

export const ModelVendorVuto: IModelVendor<DVutoServiceSettings, OpenAIAccessSchema> = {
  id: 'vuto',
  name: 'Vuto',
  displayRank: 35,
  displayGroup: 'cloud',
  location: 'cloud',
  instanceLimit: 1,
  hasServerConfigKey: 'hasLlmVuto',

  // functions
  initializeSetup: () => ({
    vutoKey: '',
  }),
  validateSetup: (setup) => {
    return setup.vutoKey?.length >= 20;
  },
  getTransportAccess: (partialSetup) => ({
    dialect: 'vuto',
    clientSideFetch: false,
    oaiKey: partialSetup?.vutoKey || '',
    oaiOrg: '',
    oaiHost: '',
  }),

  // OpenAI transport ('vuto' dialect in 'access')
  rpcUpdateModelsOrThrow: ModelVendorOpenAI.rpcUpdateModelsOrThrow,

};
