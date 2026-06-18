#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    crypto::bls12_381::{Fr, G1Affine, G2Affine},
    token, vec, Address, BytesN, Env, Map, U256, Vec,
};

// ---------------------------------------------------------------------------
// Storage keys
// ---------------------------------------------------------------------------

#[contracttype]
enum DataKey {
    Admin,
    Token,
    Denomination,
    PoolRoot,
    AspRoot,
    Commitments,
    Nullifiers,
    Vk,
}

// ---------------------------------------------------------------------------
// Groth16 types (mirrors the verifier contract, embedded here)
// ---------------------------------------------------------------------------

#[derive(Clone)]
#[contracttype]
pub struct VerificationKey {
    pub alpha: G1Affine,
    pub beta: G2Affine,
    pub gamma: G2Affine,
    pub delta: G2Affine,
    pub ic: Vec<G1Affine>,
}

#[derive(Clone)]
#[contracttype]
pub struct Proof {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PoolError {
    AlreadyInitialized = 1,
    NotAdmin = 2,
    MalformedVerifyingKey = 3,
    ProofInvalid = 4,
    NullifierSpent = 5,
    RootMismatch = 6,
    AmountMismatch = 7,
    CommitmentExists = 8,
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct VeilPool;

#[contractimpl]
impl VeilPool {
    /// One-time initializer.
    /// VK components are passed as raw ark-uncompressed bytes:
    ///   G1Affine = BytesN<96> (x||y, 48 bytes each BE)
    ///   G2Affine = BytesN<192> (x.c0||x.c1||y.c0||y.c1, 48 bytes each BE)
    ///   ic = Vec<BytesN<96>> (one per public signal + 1)
    pub fn initialize(
        env: Env,
        admin: Address,
        token: Address,
        denomination: i128,
        empty_pool_root: BytesN<32>,
        empty_asp_root: BytesN<32>,
        vk_alpha: BytesN<96>,
        vk_beta: BytesN<192>,
        vk_gamma: BytesN<192>,
        vk_delta: BytesN<192>,
        vk_ic: Vec<BytesN<96>>,
    ) -> Result<(), PoolError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(PoolError::AlreadyInitialized);
        }

        let vk = VerificationKey {
            alpha: G1Affine::from_array(&env, &vk_alpha.to_array()),
            beta: G2Affine::from_array(&env, &vk_beta.to_array()),
            gamma: G2Affine::from_array(&env, &vk_gamma.to_array()),
            delta: G2Affine::from_array(&env, &vk_delta.to_array()),
            ic: {
                let mut ic_vec: Vec<G1Affine> = Vec::new(&env);
                for pt in vk_ic.iter() {
                    ic_vec.push_back(G1Affine::from_array(&env, &pt.to_array()));
                }
                ic_vec
            },
        };

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Denomination, &denomination);
        env.storage().instance().set(&DataKey::PoolRoot, &empty_pool_root);
        env.storage().instance().set(&DataKey::AspRoot, &empty_asp_root);
        env.storage().instance().set(&DataKey::Vk, &vk);
        let commitments: Vec<BytesN<32>> = Vec::new(&env);
        env.storage().instance().set(&DataKey::Commitments, &commitments);
        let nullifiers: Map<BytesN<32>, bool> = Map::new(&env);
        env.storage().instance().set(&DataKey::Nullifiers, &nullifiers);
        Ok(())
    }

    /// Deposit exactly `denomination` tokens and register a commitment leaf.
    /// The caller must have pre-approved the pool to pull `denomination` tokens.
    /// `commitment` = Poseidon(nullifier, secret, amount) computed off-chain.
    pub fn deposit(
        env: Env,
        from: Address,
        commitment: BytesN<32>,
    ) -> Result<u32, PoolError> {
        from.require_auth();

        let mut commitments: Vec<BytesN<32>> =
            env.storage().instance().get(&DataKey::Commitments).unwrap();

        // Reject duplicate commitments (protects against replayed deposits).
        for c in commitments.iter() {
            if c == commitment {
                return Err(PoolError::CommitmentExists);
            }
        }

        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let denomination: i128 = env.storage().instance().get(&DataKey::Denomination).unwrap();

        // Pull tokens from depositor into the pool.
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&from, &env.current_contract_address(), &denomination);

        commitments.push_back(commitment.clone());
        let leaf_index = commitments.len() - 1;
        env.storage().instance().set(&DataKey::Commitments, &commitments);

        env.events().publish(("deposit",), (commitment, leaf_index));

        Ok(leaf_index)
    }

    /// Admin: update the on-chain pool Merkle root after one or more deposits.
    /// The operator runs the off-chain Merkle tree and posts the new root here.
    pub fn update_pool_root(
        env: Env,
        caller: Address,
        new_root: BytesN<32>,
    ) -> Result<(), PoolError> {
        caller.require_auth();
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        if caller != admin {
            return Err(PoolError::NotAdmin);
        }
        env.storage().instance().set(&DataKey::PoolRoot, &new_root);
        Ok(())
    }

    /// ASP (Association Set Provider): publish a new compliance set root.
    /// In production this would require a multi-sig or DAO; for the demo the admin acts as ASP.
    pub fn update_asp_root(
        env: Env,
        caller: Address,
        new_root: BytesN<32>,
    ) -> Result<(), PoolError> {
        caller.require_auth();
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        if caller != admin {
            return Err(PoolError::NotAdmin);
        }
        env.storage().instance().set(&DataKey::AspRoot, &new_root);
        Ok(())
    }

    /// Withdraw: prove knowledge of a compliant note, receive `denomination` tokens at `recipient`.
    /// Public signals order (must match circuit): [poolRoot, aspRoot, nullifierHash, recipient, amount]
    /// `proof_a`/`proof_c` are ark-uncompressed G1Affine bytes (96 bytes); `proof_b` is G2Affine (192 bytes).
    pub fn withdraw(
        env: Env,
        proof_a: BytesN<96>,
        proof_b: BytesN<192>,
        proof_c: BytesN<96>,
        pool_root: BytesN<32>,
        asp_root: BytesN<32>,
        nullifier_hash: BytesN<32>,
        recipient: Address,
        amount: i128,
    ) -> Result<(), PoolError> {
        let proof = Proof {
            a: G1Affine::from_array(&env, &proof_a.to_array()),
            b: G2Affine::from_array(&env, &proof_b.to_array()),
            c: G1Affine::from_array(&env, &proof_c.to_array()),
        };

        // 1. Check roots match stored values (prevents stale proofs).
        let stored_pool_root: BytesN<32> =
            env.storage().instance().get(&DataKey::PoolRoot).unwrap();
        let stored_asp_root: BytesN<32> =
            env.storage().instance().get(&DataKey::AspRoot).unwrap();

        if pool_root != stored_pool_root {
            return Err(PoolError::RootMismatch);
        }
        if asp_root != stored_asp_root {
            return Err(PoolError::RootMismatch);
        }

        // 2. Amount must equal denomination.
        let denomination: i128 = env.storage().instance().get(&DataKey::Denomination).unwrap();
        if amount != denomination {
            return Err(PoolError::AmountMismatch);
        }

        // 3. Nullifier must not be spent.
        let mut nullifiers: Map<BytesN<32>, bool> =
            env.storage().instance().get(&DataKey::Nullifiers).unwrap();
        if nullifiers.contains_key(nullifier_hash.clone()) {
            return Err(PoolError::NullifierSpent);
        }

        // 4. Verify Groth16 proof.
        let vk: VerificationKey = env.storage().instance().get(&DataKey::Vk).unwrap();
        let pub_signals = Self::build_pub_signals(&env, &pool_root, &asp_root, &nullifier_hash, &recipient, amount);
        let valid = Self::groth16_verify(&env, &vk, &proof, pub_signals)?;
        if !valid {
            return Err(PoolError::ProofInvalid);
        }

        // 5. Mark nullifier as spent and release funds.
        nullifiers.set(nullifier_hash, true);
        env.storage().instance().set(&DataKey::Nullifiers, &nullifiers);

        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &recipient, &denomination);

        env.events().publish(("withdraw",), (nullifier_hash, recipient, denomination));

        Ok(())
    }

    // -- Read helpers --------------------------------------------------------

    pub fn get_admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn get_pool_root(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::PoolRoot).unwrap()
    }

    pub fn get_asp_root(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::AspRoot).unwrap()
    }

    pub fn get_commitments(env: Env) -> Vec<BytesN<32>> {
        env.storage().instance().get(&DataKey::Commitments).unwrap()
    }

    pub fn get_denomination(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::Denomination).unwrap()
    }

    pub fn is_spent(env: Env, nullifier_hash: BytesN<32>) -> bool {
        let nullifiers: Map<BytesN<32>, bool> =
            env.storage().instance().get(&DataKey::Nullifiers).unwrap();
        nullifiers.contains_key(nullifier_hash)
    }

    // -- Internal: BLS12-381 Groth16 verifier --------------------------------

    fn bytes32_to_fr(env: &Env, b: &BytesN<32>) -> Fr {
        let arr = b.to_array();
        Fr::from_u256(U256::from_be_bytes(env, &soroban_sdk::Bytes::from_array(env, &arr)))
    }

    fn address_to_fr(env: &Env, addr: &Address) -> Fr {
        // Hash the address strkey bytes via SHA-256 so it fits into a field element.
        let strkey = addr.to_string();
        let raw: soroban_sdk::Bytes = strkey.to_bytes();
        let digest: BytesN<32> = env.crypto().sha256(&raw).into();
        let arr = digest.to_array();
        Fr::from_u256(U256::from_be_bytes(env, &soroban_sdk::Bytes::from_array(env, &arr)))
    }

    fn build_pub_signals(
        env: &Env,
        pool_root: &BytesN<32>,
        asp_root: &BytesN<32>,
        nullifier_hash: &BytesN<32>,
        recipient: &Address,
        amount: i128,
    ) -> Vec<Fr> {
        vec![
            env,
            Self::bytes32_to_fr(env, pool_root),
            Self::bytes32_to_fr(env, asp_root),
            Self::bytes32_to_fr(env, nullifier_hash),
            Self::address_to_fr(env, recipient),
            Fr::from_u256(U256::from_u128(env, amount as u128)),
        ]
    }

    fn groth16_verify(
        env: &Env,
        vk: &VerificationKey,
        proof: &Proof,
        pub_signals: Vec<Fr>,
    ) -> Result<bool, PoolError> {
        let bls = env.crypto().bls12_381();

        if pub_signals.len() + 1 != vk.ic.len() {
            return Err(PoolError::MalformedVerifyingKey);
        }

        let mut vk_x = vk.ic.get(0).unwrap();
        for (s, v) in pub_signals.iter().zip(vk.ic.iter().skip(1)) {
            let prod = bls.g1_mul(&v, &s);
            vk_x = bls.g1_add(&vk_x, &prod);
        }

        let neg_a = -proof.a.clone();
        let vp1 = vec![env, neg_a, vk.alpha.clone(), vk_x, proof.c.clone()];
        let vp2 = vec![env, proof.b.clone(), vk.beta.clone(), vk.gamma.clone(), vk.delta.clone()];

        Ok(bls.pairing_check(vp1, vp2))
    }
}
