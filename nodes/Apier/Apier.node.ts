import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { apierApiRequest, CHANGE_SOURCES, getChanges, normaliseOrgNumber, toRfc3339, unwrap } from './GenericFunctions';

const sourceOptions = CHANGE_SOURCES.map((value) => ({
	name: {
		brreg: 'Brønnøysund Registers',
		norges_bank: 'Norges Bank',
		nav: 'NAV Aa-Registeret',
		skatteetaten: 'Skatteetaten',
	}[value],
	value,
}));

export class Apier implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Apier',
		name: 'apier',
		icon: { light: 'file:apier.svg', dark: 'file:apier.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Norwegian company status, signing authority, compliance summary and change history from the official registers',
		defaults: { name: 'Apier' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'apierApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Company', value: 'company' },
					{ name: 'Change', value: 'change' },
				],
				default: 'company',
			},

			// Company
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['company'] } },
				options: [
					{
						name: 'Get Status',
						value: 'getStatus',
						description:
							'Get pass, fail or unknown for the company. Pass: an active company with a signing authority registered. Fail: a company that is not active. Unknown: the status could not be determined, or the company is active with no signing authority visible. Unknown is never a no.',
						action: 'Get company status',
					},
					{
						name: 'Get Authority',
						value: 'getAuthority',
						description:
							'Get the coded signing rules and prokura the Brønnøysund Registers hold for the company',
						action: 'Get company signing authority',
					},
					{
						name: 'Get Summary',
						value: 'getSummary',
						description: 'Get the company’s obligations and upcoming deadlines',
						action: 'Get company compliance summary',
					},
				],
				default: 'getStatus',
			},
			{
				displayName: 'Organisation Number',
				name: 'orgNumber',
				type: 'string',
				required: true,
				default: '',
				placeholder: '999999999',
				description: 'The nine-digit Norwegian organisation number',
				displayOptions: { show: { resource: ['company'] } },
			},
			{
				displayName: 'Horizon (Months)',
				name: 'horizonMonths',
				type: 'number',
				required: true,
				typeOptions: { minValue: 1, maxValue: 24 },
				default: 12,
				description: 'How many months ahead to list deadlines',
				displayOptions: { show: { resource: ['company'], operation: ['getSummary'] } },
			},

			// Change
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['change'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'List detected register changes, newest first',
						action: 'Get many changes',
					},
				],
				default: 'getAll',
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show: { resource: ['change'] } },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { resource: ['change'], returnAll: [false] } },
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['change'] } },
				options: [
					{
						displayName: 'Change Type',
						name: 'change_type',
						type: 'options',
						options: [
							{ name: 'Created', value: 'created' },
							{ name: 'Updated', value: 'updated' },
							{ name: 'Deleted', value: 'deleted' },
						],
						default: 'updated',
					},
					{
						displayName: 'Entity Type',
						name: 'entity_type',
						type: 'string',
						default: '',
						placeholder: 'company',
						description: 'For example company or annual_accounts for the Brønnøysund Registers',
					},
					{ displayName: 'From', name: 'from', type: 'dateTime', default: '' },
					{
						displayName: 'Organisation Number',
						name: 'entity_id',
						type: 'string',
						default: '',
						description:
							'Only changes for this organisation. Without it, changes to board members, signing rules and prokura are withheld.',
					},
					{ displayName: 'Source', name: 'source', type: 'options', options: sourceOptions, default: 'brreg' },
					{ displayName: 'To', name: 'to', type: 'dateTime', default: '' },
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let result: IDataObject | IDataObject[];

				if (resource === 'company') {
					const org = normaliseOrgNumber(this, this.getNodeParameter('orgNumber', i) as string, i);
					if (operation === 'getStatus') {
						result = unwrap(await apierApiRequest.call(this, `/api/v1/company/${org}/verify`));
					} else if (operation === 'getAuthority') {
						result = unwrap(await apierApiRequest.call(this, `/api/v1/company/${org}/authority`));
					} else {
						const horizon = this.getNodeParameter('horizonMonths', i) as number;
						result = unwrap(
							await apierApiRequest.call(this, `/api/v1/company/${org}/summary`, {
								horizon_months: horizon,
							}),
						);
					}
				} else {
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const max = returnAll ? Number.MAX_SAFE_INTEGER : (this.getNodeParameter('limit', i) as number);
					result = await getChanges.call(this, changeFilters(this, this.getNodeParameter('filters', i) as IDataObject, i), max);
				}

				const rows = Array.isArray(result) ? result : [result];
				out.push(...rows.map((json) => ({ json, pairedItem: { item: i } })));
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// Both classes hand back an error that is already theirs, so its message and HTTP status stay.
				if (error instanceof NodeOperationError) throw new NodeOperationError(this.getNode(), error);
				throw new NodeApiError(this.getNode(), error as JsonObject);
			}
		}

		return [out];
	}
}

/** Drops empty fields, checks the organisation number and adds a timezone to picked dates,
 *  so the API never sees an empty or offset-less filter value. */
function changeFilters(ctx: IExecuteFunctions, raw: IDataObject, itemIndex: number): IDataObject {
	const filters: IDataObject = {};
	for (const [key, value] of Object.entries(raw)) {
		if (value === '' || value === undefined || value === null) continue;
		if (key === 'entity_id') filters[key] = normaliseOrgNumber(ctx, String(value), itemIndex);
		else if (key === 'from' || key === 'to') filters[key] = toRfc3339(String(value), ctx.getTimezone());
		else filters[key] = value;
	}
	return filters;
}
