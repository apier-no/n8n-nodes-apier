import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { Apier } from '../nodes/Apier/Apier.node';

/** Runs the node once and records the request it sends. */
async function run(answer: object, orgNumber = '999 999 999') {
	const requests: IHttpRequestOptions[] = [];
	const parameters: Record<string, string> = {
		resource: 'company',
		operation: 'getStatus',
		orgNumber,
	};
	const context = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string) => parameters[name],
		getNode: () => ({ name: 'Apier' }),
		continueOnFail: () => false,
		getCredentials: async () => ({ baseUrl: 'https://www.apier.no' }),
		helpers: {
			httpRequestWithAuthentication: async (_credential: string, options: IHttpRequestOptions) => {
				requests.push(options);
				return { success: true, data: answer, _meta: { source: 'apier.no' } };
			},
		},
	} as unknown as IExecuteFunctions;
	const [items] = await new Apier().execute.call(context);
	return { requests, items };
}

const company = { org_number: '999999999', name: 'Eksempel AS', entity_type: 'AS' };

describe('Company: Get Status', () => {
	it('is the first and default Company operation', () => {
		const operation = new Apier().description.properties.find(
			(property) => property.name === 'operation' && property.displayOptions?.show?.resource?.includes('company'),
		);
		expect(operation?.default).toBe('getStatus');
		expect(operation?.options?.map((option) => option.name)).toEqual(['Get Status', 'Get Authority', 'Get Summary']);
	});

	it('reads /verify for the organisation and returns a pass answer with _meta beside it', async () => {
		const answer = {
			...company,
			verification_status: 'pass',
			signals: { is_active: true, has_signing_authority_defined: true },
			fail_reason: null,
		};
		const { requests, items } = await run(answer);
		expect(requests).toHaveLength(1);
		expect(requests[0].method).toBe('GET');
		expect(requests[0].url).toBe('https://www.apier.no/api/v1/company/999999999/verify');
		expect(items).toEqual([{ json: { ...answer, _meta: { source: 'apier.no' } }, pairedItem: { item: 0 } }]);
	});

	it('passes an unknown answer through as unknown, with the unseen signal still null', async () => {
		const { items } = await run({
			...company,
			verification_status: 'unknown',
			signals: { is_active: true, has_signing_authority_defined: null },
			fail_reason: null,
		});
		expect(items[0].json.verification_status).toBe('unknown');
		expect(items[0].json.signals).toEqual({ is_active: true, has_signing_authority_defined: null });
		expect(items[0].json.fail_reason).toBeNull();
	});

	it('stops on a malformed organisation number with its own message', async () => {
		await expect(run({}, '12345')).rejects.toMatchObject({
			name: 'NodeOperationError',
			message: '"12345" is not a Norwegian organisation number',
		});
	});
});
