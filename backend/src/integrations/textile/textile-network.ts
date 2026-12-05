import type { Address } from 'viem';
import type { AltanaChainInfo } from '../altana/altana-network.js';

/**
 * Textile FX on one of Altana's networks: its settlement contract (the
 * LimitOrderReactor a swap is settled by), and the vault executor that
 * settles a quote a vault fills.
 */
export interface TextileDeployment {
  reactor: Address;
  vaultExecutor?: Address;
}

/**
 * Where Textile settles among Altana's networks, from its address book
 * (fx-docs.textilecredit.com/protocol/address-book), each contract checked
 * on-chain for the functions below. Its test networks are BNB Smart Chain
 * testnet and Base Sepolia; not Celo Sepolia.
 */
export const TEXTILE: Partial<
  Record<AltanaChainInfo['key'], TextileDeployment>
> = {
  celo: {
    reactor: '0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3',
    vaultExecutor: '0x01b006d5c687bde182aa36F542f1f014144742e2',
  },
  bnb: {
    reactor: '0xe03261c0436DB575F92F09EdDF3591E2566B7D97',
    vaultExecutor: '0x23d61C82e1c38a6f115d4f5a8807f88d271E05b4',
  },
  ethereum: {
    reactor: '0x26A1aedaa26aFFc4fd9F910acFcA754A31bC43c6',
    vaultExecutor: '0xB14f2BC3587080DbD9b650D6c1dA30F620bAa473',
  },
  bnb_testnet: { reactor: '0x65B2f3847b391783e15554D5f2826FBaF318a7Df' },
  base_sepolia: { reactor: '0x3a6e177120c72fB8A95546605D4921FaDDFAe4D9' },
};

/** Textile's API (RFQ v2), mainnet and testnets alike: the key says which. */
export const TEXTILE_API = 'https://api.textilecredit.com/v2';

/**
 * What a swap calls, as the key allows it: the reactor settling one
 * signed order or several (makers bundled), or the vault executor.
 */
export const EXECUTE = 'execute((bytes,bytes))';
export const EXECUTE_BATCH = 'executeBatch((bytes,bytes)[])';
export const FILL = 'fill((bytes,bytes))';
