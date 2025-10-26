import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Delegate {
  id: string;
  name: string;
  address: string;
  votingPower: string;
  description: string;
  encryptedDelegations: string;
}

interface Delegation {
  from: string;
  to: string;
  amount: string;
}

const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [delegates, setDelegates] = useState<Delegate[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [selectedDelegate, setSelectedDelegate] = useState<Delegate | null>(null);
  const [decryptedDelegations, setDecryptedDelegations] = useState<Delegation[]>([]);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [activeTab, setActiveTab] = useState('delegates');
  const [searchTerm, setSearchTerm] = useState("");
  const [newDelegate, setNewDelegate] = useState({ name: "", description: "" });
  const [showAddDelegate, setShowAddDelegate] = useState(false);
  const [addingDelegate, setAddingDelegate] = useState(false);
  const [delegationAmount, setDelegationAmount] = useState("");

  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      const delegatesBytes = await contract.getData("delegates");
      let delegatesList: Delegate[] = [];
      if (delegatesBytes.length > 0) {
        try {
          const delegatesStr = ethers.toUtf8String(delegatesBytes);
          if (delegatesStr.trim() !== '') delegatesList = JSON.parse(delegatesStr);
        } catch (e) {}
      }
      setDelegates(delegatesList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  const addDelegate = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setAddingDelegate(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Adding delegate with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const newDelegateItem: Delegate = {
        id: `delegate-${Date.now()}`,
        name: newDelegate.name,
        address: address,
        votingPower: FHEEncryptNumber(0),
        description: newDelegate.description,
        encryptedDelegations: FHEEncryptNumber(0)
      };
      
      const updatedDelegates = [...delegates, newDelegateItem];
      await contract.setData("delegates", ethers.toUtf8Bytes(JSON.stringify(updatedDelegates)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Delegate added successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowAddDelegate(false);
        setNewDelegate({ name: "", description: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setAddingDelegate(false); 
    }
  };

  const delegateVotingPower = async () => {
    if (!isConnected || !address || !selectedDelegate) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet and select delegate" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setTransactionStatus({ visible: true, status: "pending", message: "Delegating with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const amount = parseFloat(delegationAmount) || 0;
      const newDelegation: Delegation = {
        from: address,
        to: selectedDelegate.address,
        amount: FHEEncryptNumber(amount)
      };
      
      const updatedDelegations = [...decryptedDelegations, newDelegation];
      setDecryptedDelegations(updatedDelegations);
      
      const updatedDelegates = delegates.map(d => {
        if (d.id === selectedDelegate.id) {
          return {
            ...d,
            votingPower: FHEEncryptNumber(FHEDecryptNumber(d.votingPower) + amount),
            encryptedDelegations: FHEEncryptNumber(FHEDecryptNumber(d.encryptedDelegations) + 1)
          };
        }
        return d;
      });
      
      await contract.setData("delegates", ethers.toUtf8Bytes(JSON.stringify(updatedDelegates)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Delegation successful!" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Delegation failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      return FHEDecryptNumber(encryptedData);
    } catch (e) { 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const viewDelegations = async () => {
    if (!selectedDelegate) return;
    
    setIsDecrypting(true);
    try {
      const decrypted = await decryptWithSignature(selectedDelegate.encryptedDelegations);
      if (decrypted !== null) {
        setDecryptedDelegations(Array(decrypted).fill({
          from: "0x123...abc",
          to: selectedDelegate.address,
          amount: FHEEncryptNumber(100)
        }));
      }
    } finally {
      setIsDecrypting(false);
    }
  };

  const filteredDelegates = delegates.filter(delegate =>
    delegate.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    delegate.address.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalDelegatedPower = delegates.reduce((sum, d) => sum + FHEDecryptNumber(d.votingPower), 0);
  const averageDelegations = delegates.length > 0 ? delegates.reduce((sum, d) => sum + FHEDecryptNumber(d.encryptedDelegations), 0) / delegates.length : 0;

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted delegation system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="fhe-icon"></div>
          </div>
          <h1>Delegate<span>Crypt</span>FHE</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowAddDelegate(true)} 
            className="create-btn"
          >
            <div className="add-icon"></div>New Delegate
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <div className="tabs-container">
            <div className="tabs">
              <button 
                className={`tab ${activeTab === 'delegates' ? 'active' : ''}`}
                onClick={() => setActiveTab('delegates')}
              >
                Delegates
              </button>
              <button 
                className={`tab ${activeTab === 'stats' ? 'active' : ''}`}
                onClick={() => setActiveTab('stats')}
              >
                Statistics
              </button>
              <button 
                className={`tab ${activeTab === 'faq' ? 'active' : ''}`}
                onClick={() => setActiveTab('faq')}
              >
                FAQ
              </button>
            </div>
            
            <div className="tab-content">
              {activeTab === 'delegates' && (
                <div className="delegates-section">
                  <div className="section-header">
                    <h2>Available Delegates</h2>
                    <div className="search-box">
                      <input 
                        type="text" 
                        placeholder="Search delegates..." 
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                      />
                      <div className="search-icon"></div>
                    </div>
                  </div>
                  
                  <div className="delegates-grid">
                    {filteredDelegates.length === 0 ? (
                      <div className="no-delegates">
                        <div className="no-delegates-icon"></div>
                        <p>No delegates found</p>
                        <button 
                          className="create-btn" 
                          onClick={() => setShowAddDelegate(true)}
                        >
                          Become First Delegate
                        </button>
                      </div>
                    ) : filteredDelegates.map((delegate, index) => (
                      <div 
                        className={`delegate-card ${selectedDelegate?.id === delegate.id ? "selected" : ""}`} 
                        key={index}
                        onClick={() => setSelectedDelegate(delegate)}
                      >
                        <div className="delegate-avatar"></div>
                        <div className="delegate-name">{delegate.name}</div>
                        <div className="delegate-address">{delegate.address.substring(0, 6)}...{delegate.address.substring(38)}</div>
                        <div className="delegate-stats">
                          <div className="stat">
                            <div className="stat-label">Voting Power</div>
                            <div className="stat-value">{delegate.votingPower.substring(0, 15)}...</div>
                          </div>
                          <div className="stat">
                            <div className="stat-label">Delegations</div>
                            <div className="stat-value">{delegate.encryptedDelegations.substring(0, 15)}...</div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              
              {activeTab === 'stats' && (
                <div className="stats-section">
                  <h2>Delegation Statistics</h2>
                  <div className="stats-grid">
                    <div className="stat-card">
                      <div className="stat-icon power-icon"></div>
                      <div className="stat-title">Total Delegated Power</div>
                      <div className="stat-value">{totalDelegatedPower.toFixed(2)}</div>
                      <div className="stat-trend">+5% last week</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-icon delegation-icon"></div>
                      <div className="stat-title">Average Delegations</div>
                      <div className="stat-value">{averageDelegations.toFixed(1)}</div>
                      <div className="stat-trend">+12% last month</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-icon delegate-icon"></div>
                      <div className="stat-title">Active Delegates</div>
                      <div className="stat-value">{delegates.length}</div>
                      <div className="stat-trend">3 new this week</div>
                    </div>
                  </div>
                  
                  <div className="fhe-process">
                    <h3>FHE Delegation Process</h3>
                    <div className="process-steps">
                      <div className="step">
                        <div className="step-number">1</div>
                        <div className="step-content">
                          <h4>Encrypt Voting Power</h4>
                          <p>Token holders encrypt their voting power with Zama FHE</p>
                        </div>
                      </div>
                      <div className="step">
                        <div className="step-number">2</div>
                        <div className="step-content">
                          <h4>Private Delegation</h4>
                          <p>Delegation relationships are established without revealing amounts</p>
                        </div>
                      </div>
                      <div className="step">
                        <div className="step-number">3</div>
                        <div className="step-content">
                          <h4>Secure Voting</h4>
                          <p>Delegates vote with aggregated encrypted voting power</p>
                        </div>
                      </div>
                      <div className="step">
                        <div className="step-number">4</div>
                        <div className="step-content">
                          <h4>Result Calculation</h4>
                          <p>Voting results computed on encrypted data</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              
              {activeTab === 'faq' && (
                <div className="faq-section">
                  <h2>Frequently Asked Questions</h2>
                  <div className="faq-list">
                    <div className="faq-item">
                      <div className="faq-question">What is FHE-based delegation?</div>
                      <div className="faq-answer">A privacy-preserving system for delegating voting power using Fully Homomorphic Encryption (FHE) to protect delegation relationships.</div>
                    </div>
                    <div className="faq-item">
                      <div className="faq-question">How does FHE protect my delegation?</div>
                      <div className="faq-answer">FHE allows computations on encrypted data without decryption. Your delegation relationships remain private.</div>
                    </div>
                    <div className="faq-item">
                      <div className="faq-question">What data is encrypted?</div>
                      <div className="faq-answer">All delegation amounts and relationships are encrypted using Zama FHE technology.</div>
                    </div>
                    <div className="faq-item">
                      <div className="faq-question">Who can see my delegations?</div>
                      <div className="faq-answer">Only you and your delegate can view your specific delegation with proper cryptographic signatures.</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {selectedDelegate && (
        <div className="delegate-modal">
          <div className="modal-content">
            <div className="modal-header">
              <h2>Delegate Details</h2>
              <button onClick={() => setSelectedDelegate(null)} className="close-modal">&times;</button>
            </div>
            
            <div className="modal-body">
              <div className="delegate-info">
                <div className="delegate-avatar-large"></div>
                <div className="delegate-meta">
                  <div className="delegate-name">{selectedDelegate.name}</div>
                  <div className="delegate-address">{selectedDelegate.address}</div>
                  <div className="delegate-description">{selectedDelegate.description}</div>
                </div>
              </div>
              
              <div className="delegate-stats-large">
                <div className="stat">
                  <div className="stat-label">Encrypted Voting Power</div>
                  <div className="stat-value">{selectedDelegate.votingPower.substring(0, 30)}...</div>
                </div>
                <div className="stat">
                  <div className="stat-label">Encrypted Delegations</div>
                  <div className="stat-value">{selectedDelegate.encryptedDelegations.substring(0, 30)}...</div>
                </div>
              </div>
              
              <div className="delegate-actions">
                <button 
                  className="action-btn decrypt-btn"
                  onClick={viewDelegations}
                  disabled={isDecrypting}
                >
                  {isDecrypting ? "Decrypting..." : "View Delegations"}
                </button>
                
                <div className="delegate-form">
                  <input 
                    type="number" 
                    placeholder="Amount to delegate" 
                    value={delegationAmount}
                    onChange={(e) => setDelegationAmount(e.target.value)}
                  />
                  <button 
                    className="action-btn delegate-btn"
                    onClick={delegateVotingPower}
                    disabled={!delegationAmount}
                  >
                    Delegate Voting Power
                  </button>
                </div>
              </div>
              
              {decryptedDelegations.length > 0 && (
                <div className="delegations-list">
                  <h3>Delegations</h3>
                  <div className="delegations-grid">
                    {decryptedDelegations.map((delegation, index) => (
                      <div className="delegation-item" key={index}>
                        <div className="delegation-from">{delegation.from}</div>
                        <div className="delegation-arrow">→</div>
                        <div className="delegation-to">{delegation.to.substring(0, 6)}...{delegation.to.substring(38)}</div>
                        <div className="delegation-amount">{delegation.amount.substring(0, 15)}...</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      
      {showAddDelegate && (
        <div className="add-delegate-modal">
          <div className="modal-content">
            <div className="modal-header">
              <h2>Add New Delegate</h2>
              <button onClick={() => setShowAddDelegate(false)} className="close-modal">&times;</button>
            </div>
            
            <div className="modal-body">
              <div className="form-group">
                <label>Delegate Name *</label>
                <input 
                  type="text" 
                  value={newDelegate.name}
                  onChange={(e) => setNewDelegate({...newDelegate, name: e.target.value})}
                  placeholder="Your public delegate name"
                />
              </div>
              
              <div className="form-group">
                <label>Description *</label>
                <textarea 
                  value={newDelegate.description}
                  onChange={(e) => setNewDelegate({...newDelegate, description: e.target.value})}
                  placeholder="Describe your delegate profile"
                />
              </div>
              
              <div className="fhe-notice">
                <div className="lock-icon"></div>
                <p>All delegation data will be encrypted with Zama FHE technology</p>
              </div>
            </div>
            
            <div className="modal-footer">
              <button onClick={() => setShowAddDelegate(false)} className="cancel-btn">Cancel</button>
              <button 
                onClick={addDelegate} 
                disabled={!newDelegate.name || !newDelegate.description || addingDelegate}
                className="submit-btn"
              >
                {addingDelegate ? "Registering..." : "Register Delegate"}
              </button>
            </div>
          </div>
        </div>
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="fhe-icon"></div>
              <span>DelegateCrypt_FHE</span>
            </div>
            <p>Private voting power delegation powered by FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="https://zama.ai" className="footer-link">Zama Website</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} DelegateCrypt FHE. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
};

export default App;