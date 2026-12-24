import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/ethers';
import { web } from '@zama-fhe/sdk/web';
import { getAddress, isHexString, formatUnits, ZeroAddress, ZeroHash } from 'ethers';
import { clearBalanceRequests, consumeBalanceRequest, guard } from './protocol.js';

// One operation at a time. Never reuse a transport key, decrypted value or
// permission across accounts, pages or sales. Never fall back to plaintext.
let current;
export function clearSession() {
  current?.abort();
  current = undefined;
  clearBalanceRequests();
}

function address(value) {
  const resolved = getAddress(value);
  if (resolved === ZeroAddress) throw new Error('Invalid address');
  return resolved;
}

function validHandle(value) {
  return isHexString(value, 32) && value !== ZeroHash;
}

// Only forward a one-day, one-contract user-decryption signature. Zama uses
// contractAddresses in legacy permits and allowedContracts in unified permits.
export function checkPermit(params, account, sale) {
  if (!Array.isArray(params) || params.length !== 2) throw new Error('Unexpected decryption permission');
  const [from, raw] = params;
  const { domain, primaryType, message, types } = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const unified = message.allowedContracts !== undefined;
  const fields = unified
    ? 'userAddress:address,publicKey:bytes,allowedContracts:address[],startTimestamp:uint256,durationSeconds:uint256,extraData:bytes'
    : 'publicKey:bytes,contractAddresses:address[],startTimestamp:uint256,durationDays:uint256,extraData:bytes';
  const schema = types?.[primaryType];
  const scope = message.allowedContracts ?? message.contractAddresses;
  const lifetime = Number(unified ? message.durationSeconds : message.durationDays);
  const start = Number(message.startTimestamp);
  if (address(from) !== account || primaryType !== 'UserDecryptRequestVerification' ||
      !Array.isArray(schema) || schema.map(field => field.name + ':' + field.type).join(',') !== fields ||
      !isHexString(message.publicKey, true) || message.publicKey === '0x' || !isHexString(message.extraData, true) ||
      domain.name !== 'Decryption' || domain.version !== '1' || Number(domain.chainId) !== 97 ||
      address(domain.verifyingContract) !== address(bscTestnet.verifyingContractAddressDecryption) ||
      (unified ? address(message.userAddress) !== account : message.userAddress !== undefined) ||
      (message.allowedContracts !== undefined && message.contractAddresses !== undefined) ||
      (message.durationSeconds !== undefined && message.durationDays !== undefined) ||
      !Number.isSafeInteger(start) || Math.abs(Date.now()/1000 - start) > 600 ||
      !Array.isArray(scope) || scope.length !== 1 || address(scope[0]) !== sale ||
      !Number.isSafeInteger(lifetime) || !(lifetime > 0 && lifetime <= (unified ? 86400 : 1))) {
    throw new Error('Unexpected decryption permission');
  }
}

export async function withSDK(provider, user, contract, canSign, run) {
  clearSession();
  const account = address(user);
  const sale = address(contract);
  const task = new AbortController();
  current = task;
  const { signal } = task;
  const stop = () => task.abort();
  const events = ['accountsChanged', 'chainChanged', 'disconnect'];
  async function checkWallet() {
    signal.throwIfAborted();
    const [chain, accounts] = await Promise.all([
      provider.request({ method: 'eth_chainId' }),
      provider.request({ method: 'eth_accounts' })
    ]);
    if (Number(chain) !== 97 || address(accounts[0]) !== account) stop();
    signal.throwIfAborted();
  }
  const ethereum = {
    on: provider.on?.bind(provider) ?? (() => {}),
    removeListener: provider.removeListener?.bind(provider) ?? (() => {}),
    async request(request) {
      signal.throwIfAborted();
      if (request.method === 'eth_signTypedData_v4' && canSign) {
        checkPermit(request.params, account, sale);
        await checkWallet();
        const signature = await provider.request(request);
        await checkWallet();
        return signature;
      }
      if (!['eth_chainId', 'eth_accounts', 'eth_call', 'eth_blockNumber', 'eth_getBlockByNumber'].includes(request.method)) {
        throw new Error('Unexpected SDK wallet request');
      }
      return provider.request(request);
    }
  };

  let sdk;
  try {
    if (!globalThis.isSecureContext || !globalThis.crypto?.subtle || bscTestnet.id !== 97) {
      throw new Error('Secure context required');
    }
    for (const event of events) provider.on?.(event, stop);
    await checkWallet();
    sdk = new ZamaSDK(createConfig({
      chains: [bscTestnet],
      ethereum,
      relayers: { 97: web({ offloadWorker: new URL('./encrypt.worker.js', document.baseURI) }) },
      storage: new MemoryStorage(),
      permitTTL: 1,
      telemetry: 'off'
    }));
    await sdk.signer.refreshWalletAccount();
    signal.throwIfAborted();
    const result = await run(sdk, account, sale, signal);
    await checkWallet();
    return result;
  } catch {
    // Relayer/provider errors may include input or permit details. Never surface them.
    throw new Error(signal.aborted ? 'Wallet session changed' : 'Zama operation failed');
  } finally {
    if (current === task) current = undefined;
    sdk?.terminate();
    for (const event of events) provider.removeListener?.(event, stop);
  }
}

export async function encryptLots(provider, account, saleAddress, lots) {
  if (!Number.isInteger(lots) || lots < 1 || lots > 100) throw new Error('Invalid lot count');
  return withSDK(provider, account, saleAddress, false, async (sdk, userAddress, contractAddress, signal) => {
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: [{ type: 'euint64', value: BigInt(lots) }], userAddress, contractAddress
    }, { signal });
    if (encryptedValues.length !== 1 || !validHandle(encryptedValues[0]) ||
        !isHexString(inputProof, true) || inputProof === '0x') throw new Error('Invalid proof');
    return { handle: encryptedValues[0], proof: inputProof };
  });
}

async function decryptValues(provider, account, saleAddress, handles) {
  const ordered = handles.map(handle => handle.toLowerCase());
  return withSDK(provider, account, saleAddress, true, async (sdk, _user, contractAddress, signal) => {
    // decryptValues obtains the bidder's permit and decrypts locally. Avoid
    // sending duplicate ciphertext references when two resulting handles match.
    const inputs = [...new Set(ordered)].map(encryptedValue => ({ encryptedValue, contractAddress }));
    const plaintext = await sdk.decryption.decryptValues(inputs, { signal });
    return ordered.map(handle => {
      const value = plaintext[handle];
      if (typeof value !== 'bigint' || value < 0n || value >= (1n << 64n)) throw new Error('Invalid result');
      return value;
    });
  });
}

export async function decryptResult(provider, account, saleAddress, handles) {
  if (!Array.isArray(handles) || handles.length !== 5 || !Array.from(handles).every(validHandle)) {
    throw new Error('Missing settlement handles');
  }
  return decryptValues(provider, account, saleAddress, handles);
}

// Each asset has its own contract and therefore its own single-contract permit.
// The all-zero uninitialized ERC-7984 handle needs no signature or relayer call.
export async function decryptBalance(provider, account, contract, handle) {
  consumeBalanceRequest(provider, account, contract, handle);
  if (handle === ZeroHash) {
    clearSession();
    await guard(provider, account);
    return '0';
  }
  if (!validHandle(handle)) throw new Error('Invalid balance handle');
  const [units] = await decryptValues(provider, account, contract, [handle]);
  return formatUnits(units, 6).replace(/\.0$/, '');
}
