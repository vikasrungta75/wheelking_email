/** The mail source in use: Microsoft Graph, or synthetic demo emails when MAIL_SOURCE=demo. */
import { graphSource, graphConfigured } from './graph';
import { demoSource } from './demoSource';

export const mailSource = () => (process.env.MAIL_SOURCE === 'demo' ? demoSource : graphSource);
export const sourceReady = async () => process.env.MAIL_SOURCE === 'demo' || (await graphConfigured());
