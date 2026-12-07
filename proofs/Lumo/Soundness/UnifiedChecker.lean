import Lumo.Soundness.UnifiedExhaustive
import Lumo.Soundness.UnifiedUnlabel
import Lumo.Soundness.UnifiedInterpreter

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! An algorithmic type checker for annotated LTIR. An annotated term records the types
that `CompTy` leaves implicit: thunk captures and results, `roll`/`unroll` mu types, the
intermediate types of `let`, `app`, `match`, and the boundary label at which a `with`
body or handler clause is checked. Erasing the annotations gives a `Comp`. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

deriving instance DecidableEq for Operation
deriving instance DecidableEq for FunctionSig

mutual
inductive AVal where
  | var (index : Nat) (type : VTy) (loc : Scope)
  | tag (name : String)
  | tuple (loc : Scope) (fields : List AVal)
  | thunk (loc : Scope) (result : CTy) (body : AComp)
  | roll (x : String) (body : VTy) (loc : Scope) (payload : AVal)
  | unroll (x : String) (body : VTy) (loc : Scope) (value : AVal)
  | cap (boundary : Nat) (slot cap : String) (loc : Scope)
inductive AComp where
  | var (index : Nat) (type : CTy) (loc : Scope)
  | ret (value : AVal)
  | letE (type : VTy) (loc : Scope) (first body : AComp)
  | force (result : CTy) (loc : Scope) (value : AVal)
  | fn (loc : Scope) (effects : EffectSet) (values : List VTy) (computations : List CTy) (result : CTy)
      (body : AComp)
  | app (effects : EffectSet) (values : List VTy) (computations : List CTy) (result : CTy) (loc : Scope)
      (callee : AComp) (args : List AVal) (comps : List AComp)
  | global (f : FunctionSig) (refs : EffectSet) (loc : Scope) (caps : List AVal)
  | bundle (loc : Scope) (fields : List AField)
  | bundleApp (types : List (String × CTy)) (result : CTy) (loc : Scope) (target : AComp) (tag : String)
  | matchE (type : VTy) (valueLoc : Scope) (result : CTy) (loc : Scope) (value : AVal) (cases : List ACase)
  | dup (type : VTy) (loc : Scope) (value : AVal) (body : AComp)
  | drop (value : AVal)
  | handler (result : VTy) (caps : List String) (loc : Scope) (clauses : List AClause)
  | withE (result : VTy) (loc : Scope) (boundary : Nat) (block : ABlock)
  | perform (ref : CapRef) (o : Operation) (loc : Scope) (cap : AVal) (op : String) (args : List AVal)
  | abortAt (boundary : Nat) (valueLoc : Scope) (value : AVal)
  /-- A perform on a `bot_v` capability: dead code, typed `bot_c`. -/
  | performBot (cap : AVal) (op : String) (args : List AVal)
  /-- A call whose capability arguments include a `bot_v` one, at the recorded types. -/
  | globalBot (f : FunctionSig) (types : List VTy) (caps : List AVal)
inductive AField where
  | mk (tag : String) (type : CTy) (body : AComp)
inductive ACase where
  | mk (pat : Pat) (body : AComp)
inductive AClause where
  | mk (cap op : String) (params : List VTy) (boundary : Nat) (body : AComp)
/-- A block; each binding records the locality its handler is used at. -/
inductive ABlock where
  | body (body : AComp)
  | bind (names : List (String × String)) (handler : AComp) (rest : ABlock)
end

mutual
def AVal.erase : AVal → Val
  | .var i _ _ => .var i
  | .tag n => .tag n
  | .tuple _ vs => .tuple (AVals.erase vs)
  | .thunk _ _ b => .thunk b.erase
  | .roll x t _ v => .roll x t v.erase
  | .unroll _ _ _ v => .unroll v.erase
  | .cap l a c _ => .cap l a c
def AVals.erase : List AVal → List Val
  | [] => []
  | v :: vs => v.erase :: AVals.erase vs
def AComp.erase : AComp → Comp
  | .var i _ _ => .var i
  | .ret v => .ret v.erase
  | .letE _ _ c b => .letE c.erase b.erase
  | .force _ _ v => .force v.erase
  | .fn _ es vs cs _ b => .fn es vs cs b.erase
  | .app _ _ _ _ _ f vs cs => .app f.erase (AVals.erase vs) (AComps.erase cs)
  | .global f _ _ caps => .global f.name (AVals.erase caps)
  | .bundle _ fs => .bundle (AFields.erase fs)
  | .bundleApp _ _ _ c tag => .bundleApp c.erase tag
  | .matchE _ _ _ _ v cs => .matchE v.erase (ACases.erase cs)
  | .dup _ _ v b => .dup v.erase b.erase
  | .drop v => .drop v.erase
  | .handler r _ _ cs => .handler r (AClauses.erase cs)
  | .withE _ _ _ k => .withE (ABlock.erase k)
  | .perform _ _ _ c op vs => .perform c.erase op (AVals.erase vs)
  | .abortAt l _ v => .abortAt l v.erase
  | .performBot c op vs => .perform c.erase op (AVals.erase vs)
  | .globalBot f _ caps => .global f.name (AVals.erase caps)
def AComps.erase : List AComp → List Comp
  | [] => []
  | c :: cs => c.erase :: AComps.erase cs
def AFields.erase : List AField → List (String × Comp)
  | [] => []
  | .mk t _ c :: fs => (t, c.erase) :: AFields.erase fs
def ACases.erase : List ACase → List (Pat × Comp)
  | [] => []
  | .mk p b :: cs => (p, b.erase) :: ACases.erase cs
def AClauses.erase : List AClause → List Clause
  | [] => []
  | .mk cap op ts l b :: cs => .mk cap op ts (b.erase.unlabel l) :: AClauses.erase cs
def ABlock.erase : ABlock → Block
  | .body b => .body b.erase
  | .bind ns h k => .bind ns h.erase k.erase
end

mutual
def AVal.ty : AVal → VTy
  | .var _ t _ => t
  | .tag n => .tag n
  | .tuple _ vs => .tuple (AVals.ty vs)
  | .thunk _ r _ => .thunk r
  | .roll x t _ _ => .mu x t
  | .unroll x t _ _ => t.subst x (.mu x t)
  | .cap l a c _ => .cap (.local l a c)
def AVals.ty : List AVal → List VTy
  | [] => []
  | v :: vs => v.ty :: AVals.ty vs
end

/-- The locality a checked value is typed at. -/
def AVal.loc : AVal → Scope
  | .var _ _ m | .tuple m _ | .thunk m _ _ | .roll _ _ m _ | .unroll _ _ m _ | .cap _ _ _ m => m
  | .tag _ => []

def AFields.types : List AField → List (String × CTy)
  | [] => []
  | .mk t r _ :: fs => (t, r) :: AFields.types fs

def AComp.ty : AComp → CTy
  | .var _ r _ => r
  | .ret v => .ret v.ty
  | .letE _ _ _ b => b.ty
  | .force r _ _ => r
  | .fn _ es vs cs r _ => .fn es vs cs r
  | .app _ _ _ r _ _ _ _ => r
  | .global f refs _ _ => f.type refs
  | .bundle _ fs => .bundle (AFields.types fs)
  | .bundleApp _ r _ _ _ => r
  | .matchE _ _ r _ _ _ => r
  | .dup _ _ _ b => b.ty
  | .drop _ => .ret (.tuple [])
  | .handler r caps _ _ => .handler r caps
  | .withE r _ _ _ => .ret r
  | .perform _ o _ _ _ _ => .ret o.result
  | .abortAt _ _ _ => .ret .bot_v
  | .performBot _ _ _ | .globalBot _ _ _ => .bot_c

/-- The locality a checked computation is typed at. -/
def AComp.loc : AComp → Scope
  | .var _ _ m | .force _ m _ | .fn m _ _ _ _ _ | .app _ _ _ _ m _ _ _ | .global _ _ m _ | .bundle m _
  | .bundleApp _ _ m _ _ | .matchE _ _ _ m _ _ | .handler _ _ m _ | .withE _ m _ _
  | .perform _ _ m _ _ _ => m
  | .ret v => v.loc
  | .letE _ _ _ b | .dup _ _ _ b => b.loc
  | .drop _ | .abortAt _ _ _ | .performBot _ _ _ | .globalBot _ _ _ => []

/-- The locality of a list typed at `m`: a list's typing records `m` exactly, and an empty
list is typed at `[]`. -/
def nilOr {α : Type} : List α → Scope → Scope
  | [], _ => []
  | _ :: _, m => m

/-! Decidable pieces. -/

/-- A capability argument type a call on dead code accepts: `bot_v` or a capability. -/
def VTy.botOrCap : VTy → Bool
  | .bot_v | .cap _ => true
  | _ => false

theorem VTy.botOrCap_iff {t : VTy} : t.botOrCap = true ↔ t = .bot_v ∨ ∃ c, t = .cap c := by
  cases t <;> simp [VTy.botOrCap]

/-- A value typed at `q, mq` also has type `t` at locality `m`. -/
def wideV (s : Scope) (q : VTy) (mq : Scope) (t : VTy) (m : Scope) : Bool :=
  subV q t && decide (mq <:+ m) && decide (m <:+ s) && vwf m [] t

/-- The head type and locality reach the expected ones: equal, or widened to a formed one. -/
def wideC (s : Scope) (q : CTy) (mq : Scope) (r : CTy) (m : Scope) : Bool :=
  decide (q = r) && (decide (mq = m) || q.global && decide (m = [])) ||
  (subC q r && cwf m [] r && (decide (mq <:+ m) || q.global) && decide (m <:+ s))

theorem wideC_iff : wideC s q mq r m = true ↔ Widen s q mq r m := by
  simp [wideC, Widen, subC_iff_SubC, cwf_iff, and_assoc]

def opAt (sig : Signature) (cap op : String) (o : Operation) : Bool :=
  sig.capabilities.any fun d => decide (d.name = cap) && memb o d.operations && decide (o.name = op)

theorem opAt_iff : opAt sig cap op o = true ↔ OperationAt sig cap op o := by
  simp [opAt, OperationAt, and_assoc]

def AbortEnv.labels (A : AbortEnv) : List Nat :=
  A.flatMap fun e => e.1 :: (e.2.1.labels ++ Scope.labels e.2.2)

def VCtx.labels (Γ : ValueContext) : List Nat := Γ.flatMap fun e => e.1.labels ++ Scope.labels e.2

def Ctx.labels (Δ : ComputationContext) : List Nat := Δ.flatMap fun e => Scope.labels e.1 ++ e.2.labels

/-- Labels that a boundary chosen for checking must avoid. -/
def checkLabels (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext) (es : EffectSet) :
    List Nat :=
  Scope.labels s ++ A.labels ++ VCtx.labels Γ ++ Ctx.labels Δ ++ es.flatMap Effects.CapRef.labels

/-- The parts of `ClausesTy` that only look at clause keys and the signature. -/
def clausesShape (sig : Signature) (caps : List String) (cs : List Clause) : Bool :=
  caps.all (fun cap => sig.capabilities.any fun d => decide (d.name = cap)) &&
  cs.all (fun cl => match cl with
    | .mk cap op ts _ => memb cap caps && sig.capabilities.any fun d => decide (d.name = cap) &&
        d.operations.any fun o => decide (o.name = op) && decide (ts = o.params)) &&
  caps.all (fun cap => sig.capabilities.all fun d => !decide (d.name = cap) ||
    d.operations.all fun o => cs.any fun cl => match cl with
      | .mk cap' op ts _ => decide (cap' = cap) && decide (op = o.name) && decide (ts = o.params)) &&
  decide (Clauses.keys cs).Nodup

/-- The locality a block binding is typed at: its own, or the block result's when the handler
never returns, since a global head reaches every locality. -/
def bindLoc (q : CTy) (mq m : Scope) : Scope := if q.global then m else mq

/-- Any locality a handler binding is typed at fits the block when `bindLoc` does. -/
theorem bindLoc_complete (hw : Widen s q mq (.handler r cs) mh) (hreg : CWF mq [] q) (hls : mq <:+ s)
    (hwr : VWF m [] r) (hm : m <:+ s) (hfit : mh <:+ m ∨ r.plain = true) :
    Widen s q mq (.handler r cs) (bindLoc q mq m) ∧ (bindLoc q mq m <:+ m ∨ r.plain = true) := by
  unfold bindLoc
  by_cases hg : q.global = true
  · simp only [hg, ite_true]
    exact ⟨.inr ⟨hw.sub, .handler hwr, .inr hg, hm⟩, .inl (List.suffix_refl _)⟩
  · simp only [hg, Bool.false_eq_true, ite_false]
    have hsh := subC_shape hw.sub
    cases q with
    | handler r0 caps0 =>
      obtain ⟨_, he, _⟩ := hsh
      cases he
      cases hreg with
      | handler hv => exact ⟨.inr ⟨hw.sub, .handler hv, .inl (List.suffix_refl _), hls⟩,
          hfit.imp_left ((hw.loc (by simpa using hg)).trans)⟩
    | ret _ => obtain ⟨_, he, _⟩ := hsh; cases he
    | fn => obtain ⟨_, _, _, _, he, _⟩ := hsh; cases he
    | bundle => obtain ⟨_, he, _⟩ := hsh; cases he
    | bot_c => simp [CTy.global] at hg

/-! The checker. `okV`/`okC` check a term at its recorded head type and locality. -/

mutual
def okV (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → AVal → Bool
  | s, _, Γ, _, .var i t m => (decide (Γ[i]? = some (t, m)) && decide (m <:+ s) ||
      t.plain && decide (m = []) && decide (Γ[i]?.map Prod.fst = some t)) && vwf m [] t
  | _, _, _, _, .tag _ => true
  | s, A, Γ, Δ, .tuple m vs => decide (nilOr vs m = m) && decide (m <:+ s) && okVs sig s A Γ Δ m vs
  | s, A, Γ, Δ, .thunk m r b => decide (m <:+ s) && cwf m [] r &&
      okC sig m (restrictb A m) Γ Δ (Scope.capabilities m) b && wideC m b.ty b.loc r m
  | s, A, Γ, Δ, .roll x t m v => vwf m [] (.mu x t) &&
      okV sig s A Γ Δ v && wideV s v.ty v.loc (t.subst x (.mu x t)) m
  | s, A, Γ, Δ, .unroll x t m v => okV sig s A Γ Δ v && wideV s v.ty v.loc (.mu x t) m &&
      vwf m [] (t.subst x (.mu x t))
  | s, _, _, _, .cap l a c m => memb (Resource.capability (.local l a c)) m && decide (m <:+ s)
/-- Every value is accepted and fits in locality `m`. -/
def okVs (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → Scope → List AVal → Bool
  | _, _, _, _, _, [] => true
  | s, A, Γ, Δ, m, v :: vs => okV sig s A Γ Δ v && decide (v.loc <:+ m) && okVs sig s A Γ Δ m vs
def checkVs (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → List AVal → List VTy →
    Scope → Bool
  | _, _, _, _, [], [], _ => true
  | s, A, Γ, Δ, v :: vs, t :: ts, m => okV sig s A Γ Δ v && wideV s v.ty v.loc t m &&
      checkVs sig s A Γ Δ vs ts m
  | _, _, _, _, _, _, _ => false
def okC (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → AComp → Bool
  | s, _, _, Δ, es, .var i r sc => decide (Δ[i]? = some (sc, r)) && decide (sc <:+ s) &&
      effInclb r.effects es && cwf sc [] r
  | s, A, Γ, Δ, _, .ret v => okV sig s A Γ Δ v
  | s, A, Γ, Δ, es, .letE t m c b => okC sig s A Γ Δ es c && wideC s c.ty c.loc (.ret t) m &&
      okC sig s A ((t, m) :: Γ) Δ es b
  | s, A, Γ, Δ, _, .force r m v => okV sig s A Γ Δ v && wideV s v.ty v.loc (.thunk r) m
  | s, A, Γ, Δ, _, .fn m fs vs cs r b => decide (m <:+ s) && cwf m [] (.fn fs vs cs r) &&
      okC sig (.call 0 :: Scope.shift m) (shiftAbortEnv (restrictb A m)) (enterValues m vs Γ)
        (enterContext m cs Δ) fs b &&
      wideC (.call 0 :: Scope.shift m) b.ty b.loc r (Scope.shift m)
  | s, A, Γ, Δ, es, .app fs ts rs r m f vs cs => okC sig s A Γ Δ es f &&
      wideC s f.ty f.loc (.fn fs ts rs r) m && effInclb fs es && checkVs sig s A Γ Δ vs ts s &&
      checkCs sig s A Γ Δ cs rs s
  | s, A, Γ, Δ, _, .global f refs m caps => memb f sig.functions &&
      decide (refs.map Effects.CapRef.cap = f.capabilities) && decide (nilOr caps m = m) &&
      checkVs sig s A Γ Δ caps (refs.map VTy.cap) m && inclb (refScope refs) s && cwf m [] (f.type refs)
  | s, A, Γ, Δ, es, .bundle m fs => decide (nilOr fs m = m) && okFields sig s A Γ Δ es m fs &&
      decide ((AFields.erase fs).map Prod.fst).Nodup
  | s, A, Γ, Δ, es, .bundleApp ts r m c tag => okC sig s A Γ Δ es c && wideC s c.ty c.loc (.bundle ts) m &&
      memb (tag, r) ts
  | s, A, Γ, Δ, es, .matchE t mv r m v cs => okV sig s A Γ Δ v && wideV s v.ty v.loc t mv &&
      covers ((ACases.erase cs).map fun pb => [pb.1]) [t] && decide (nilOr cs m = m) &&
      okCases sig s A Γ Δ es t mv r m cs && cwf m [] r
  | s, A, Γ, Δ, es, .dup t mv v b => okV sig s A Γ Δ v && wideV s v.ty v.loc t mv &&
      okC sig s A ((t, mv) :: Γ) Δ es b
  | s, A, Γ, Δ, _, .drop v => okV sig s A Γ Δ v
  | s, A, Γ, Δ, es, .handler r caps m cs => decide (m <:+ s) && vwf m [] r && decide caps.Nodup &&
      clausesShape sig caps (AClauses.erase cs) && okClauses sig m (restrictb A m) Γ Δ es r cs
  | s, A, Γ, Δ, es, .withE r m l k => vwf m [] r &&
      decide ((Block.names (ABlock.erase k)).map Prod.fst).Nodup && decide (m <:+ s) &&
      !memb l (checkLabels s A Γ Δ es ++ (ABlock.erase k).labels) &&
      okBlock sig s A Γ Δ es l r m k
  | s, A, Γ, Δ, _, .perform ref o m c op vs => okV sig s A Γ Δ c && wideV s c.ty c.loc (.cap ref) m &&
      opAt sig ref.cap op o && checkVs sig s A Γ Δ vs o.params s &&
      vwf (ResumptionScope s) [] o.result
  | s, A, Γ, Δ, _, .abortAt l mv v => match A.lookup l with
    | some (r, mb) => memb (Resource.abort l) s && okV sig s A Γ Δ v && wideV s v.ty v.loc r mv &&
        decide (mv <:+ mb)
    | none => false
  | s, A, Γ, Δ, _, .performBot c _ vs => okV sig s A Γ Δ c && wideV s c.ty c.loc .bot_v s &&
      okVs sig s A Γ Δ s vs
  | s, A, Γ, Δ, _, .globalBot f ts caps => memb f sig.functions &&
      decide (ts.length = f.capabilities.length) && ts.all VTy.botOrCap && memb .bot_v ts &&
      checkVs sig s A Γ Δ caps ts s
def checkCs (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → List AComp →
    List CTy → Scope → Bool
  | _, _, _, _, [], [], _ => true
  | s, A, Γ, Δ, c :: cs, r :: rs, m => okC sig s A Γ Δ r.effects c && wideC s c.ty c.loc r m &&
      checkCs sig s A Γ Δ cs rs m
  | _, _, _, _, _, _, _ => false
def okFields (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
    Scope → List AField → Bool
  | _, _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, m, .mk _ r c :: fs => okC sig s A Γ Δ es c && wideC s c.ty c.loc r m &&
      okFields sig s A Γ Δ es m fs
def okCases (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
    VTy → Scope → CTy → Scope → List ACase → Bool
  | _, _, _, _, _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, t, mv, r, m, .mk p b :: cs => casePattern? p &&
      okC sig s A ((patternBindings p t).map (·, mv) ++ Γ) Δ es b && wideC s b.ty b.loc r m &&
      okCases sig s A Γ Δ es t mv r m cs
/-- Clauses run in the handler's scope `s`; each result fits in `s`. -/
def okClauses (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
    VTy → List AClause → Bool
  | _, _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, r, .mk cap op ts l b :: cs =>
      !memb l (checkLabels s A Γ Δ es ++ r.labels ++ (b.erase.unlabel l).labels) &&
      sig.capabilities.all (fun d => !decide (d.name = cap) || d.operations.all fun o =>
        !(decide (o.name = op) && decide (o.params = ts)) ||
        (okC sig (.abort l :: s) ((l, (r, s)) :: A) (o.params.map (·, .abort l :: s) ++ Γ) Δ es b &&
          wideC (.abort l :: s) b.ty b.loc (.ret o.result) s)) &&
      okClauses sig s A Γ Δ es r cs
/-- Each binding is checked with the capabilities of the bindings before it (spec :298). -/
def okBlock (sig : Signature) : Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
    Nat → VTy → Scope → ABlock → Bool
  | s, A, Γ, Δ, es, _, r, m, .body b => okC sig s A Γ Δ es b && wideC s b.ty b.loc (.ret r) m
  | s, A, Γ, Δ, es, l, r, m, .bind ns h k => okC sig s A Γ Δ es h &&
      wideC s h.ty h.loc (.handler r (ns.map Prod.snd)) (bindLoc h.ty h.loc m) &&
      (decide (bindLoc h.ty h.loc m <:+ m) || r.plain) &&
      okBlock sig (capScope l ns ++ s) A ((capTypes l ns).map (·, capScope l ns ++ s) ++ Γ) Δ
        (capRefs l ns ++ es) l r m k
end

/-! Moving a derivation from the boundary the checker used to any other fresh one. -/

theorem VTys.labels_mem {Γ : List VTy} (h : t ∈ Γ) : ∀ k ∈ t.labels, k ∈ VTys.labels Γ := by
  induction Γ with
  | nil => cases h
  | cons u Γ ih =>
    intro k hk
    simp only [VTys.labels, List.mem_append]
    rcases List.mem_cons.mp h with rfl | h
    · exact .inl hk
    · exact .inr (ih h k hk)

section
variable {la lb : Nat}

theorem ctx_swap_fixed (ha : la ∉ checkLabels s A Γ Δ es) (hb : lb ∉ checkLabels s A Γ Δ es) :
    Scope.remap (swapRef la lb) (swapLabel la lb) s = s ∧
    AbortEnv.remap (swapRef la lb) (swapLabel la lb) A = A ∧
    ValueContext.remap (swapRef la lb) (swapLabel la lb) Γ = Γ ∧
    ComputationContext.remap (swapRef la lb) (swapLabel la lb) Δ = Δ ∧
    es.map (swapRef la lb) = es := by
  simp only [checkLabels, List.mem_append, not_or] at ha hb
  obtain ⟨⟨⟨⟨hs, hA⟩, hΓ⟩, hΔ⟩, hes⟩ := ha
  obtain ⟨⟨⟨⟨hs', hA'⟩, hΓ'⟩, hΔ'⟩, hes'⟩ := hb
  refine ⟨Scope.remap_swap_fixed hs hs', ?_, ?_, ?_, effects_swap_fixed hes hes'⟩
  · apply map_fixed'
    rintro ⟨k, t, mb⟩ hm
    have hk : ∀ x, x ∈ k :: (t.labels ++ Scope.labels mb) → x ∈ AbortEnv.labels A :=
      fun x hx => List.mem_flatMap.mpr ⟨(k, t, mb), hm, hx⟩
    simp only [Prod.mk.injEq]
    exact ⟨swapLabel_of_ne (fun h => hA (hk _ (h ▸ List.mem_cons_self)))
        (fun h => hA' (hk _ (h ▸ List.mem_cons_self))),
      VTy.swap_fixed t la lb (fun h => hA (hk _ (by simp [h]))) (fun h => hA' (hk _ (by simp [h]))),
      Scope.remap_swap_fixed (fun h => hA (hk _ (by simp [h]))) (fun h => hA' (hk _ (by simp [h])))⟩
  · apply map_fixed'
    rintro ⟨t, m⟩ hm
    have hk : ∀ x, x ∈ t.labels ++ Scope.labels m → x ∈ VCtx.labels Γ :=
      fun x hx => List.mem_flatMap.mpr ⟨(t, m), hm, hx⟩
    simp only [Prod.mk.injEq]
    exact ⟨VTy.swap_fixed t la lb (fun h => hΓ (hk _ (by simp [h]))) (fun h => hΓ' (hk _ (by simp [h]))),
      Scope.remap_swap_fixed (fun h => hΓ (hk _ (by simp [h]))) (fun h => hΓ' (hk _ (by simp [h])))⟩
  · apply map_fixed'
    rintro ⟨sc, r⟩ hm
    have hk : ∀ x, x ∈ Scope.labels sc ++ r.labels → x ∈ Ctx.labels Δ :=
      fun x hx => List.mem_flatMap.mpr ⟨(sc, r), hm, hx⟩
    simp only [Prod.mk.injEq]
    exact ⟨Scope.remap_swap_fixed (fun h => hΔ (hk _ (List.mem_append_left _ h)))
        (fun h => hΔ' (hk _ (List.mem_append_left _ h))),
      CTy.swap_fixed r la lb (fun h => hΔ (hk _ (List.mem_append_right _ h)))
        (fun h => hΔ' (hk _ (List.mem_append_right _ h)))⟩
end

/-- A clause body checked at boundary `l0` is typed at every boundary fresh like `l0`. -/
theorem clause_transport {b : Comp} (hsig : sig.WellFormed) (hst : SigFormed sig)
    (hp : VWFs [] [] ps) (hres : VWF [] [] res)
    (h : CompTy sig (.abort l0 :: s) ((l0, (r, s)) :: A) (ps.map (·, .abort l0 :: s) ++ Γ) Δ es
      (b.labelAbort l0) (.ret res) s)
    (hff : FrameFree (b.labelAbort l0))
    (h0 : l0 ∉ checkLabels s A Γ Δ es ++ r.labels ++ b.labels)
    (h1 : l ∉ checkLabels s A Γ Δ es ++ r.labels ++ b.labels) :
    CompTy sig (.abort l :: s) ((l, (r, s)) :: A) (ps.map (·, .abort l :: s) ++ Γ) Δ es
      (b.labelAbort l) (.ret res) s := by
  simp only [List.mem_append, not_or] at h0 h1
  obtain ⟨hs, hA, hΓ, hΔ, hes⟩ := ctx_swap_fixed h0.1.1 h1.1.1
  have := CompTy.remap (swap_remapOK l0 l) hsig (hst.stable _) h hff (swap_capOK _ _ _)
  simp only [ValueContext.remap_append_map, Scope.remap_cons', Resource.remap, swapLabel_left, hs,
    AbortEnv.remap_cons', hA, hΓ, hΔ, hes, ← VTys.remap_eq_map, VTys.remap_closed _ hp,
    VTy.swap_fixed r l0 l h0.1.2 h1.1.2, Comp.remap_labelAbort, Comp.swap_fixed b l0 l h0.2 h1.2,
    CTy.remap, VTy.remap_closed _ hres] at this
  exact this

/-- A block checked at boundary `l0` is typed at every boundary fresh like `l0`. -/
theorem block_transport {k : Block} (hsig : sig.WellFormed) (hst : SigFormed sig) (hr : VWF m [] r)
    (hm : m <:+ s) (h : BlockTy sig [] s A Γ Δ es l0 r m k) (hff : Block.FrameFree k)
    (h0 : l0 ∉ checkLabels s A Γ Δ es ++ k.labels)
    (h1 : l ∉ checkLabels s A Γ Δ es ++ k.labels) :
    BlockTy sig [] s A Γ Δ es l r m k := by
  simp only [List.mem_append, not_or] at h0 h1
  obtain ⟨hs, hA, hΓ, hΔ, hes⟩ := ctx_swap_fixed h0.1 h1.1
  have hsl : l0 ∉ Scope.labels s := fun h => h0.1 (by simp [checkLabels, h])
  have hsl' : l ∉ Scope.labels s := fun h => h1.1 (by simp [checkLabels, h])
  have hml : l0 ∉ Scope.labels m := fun h => hsl (labels_of_suffix hm h)
  have hml' : l ∉ Scope.labels m := fun h => hsl' (labels_of_suffix hm h)
  have := BlockTy.remap (swap_remapOK l0 l) hsig (hst.stable _) h hff (swap_capOK _ _ _)
  simp only [swapLabel_left, hs, hA, hΓ, hΔ, hes, Block.swap_fixed k l0 l h0.2 h1.2,
    VTy.swap_fixed_of hr hml hml', Scope.remap_swap_fixed hml hml'] at this
  exact this

theorem forall_clause {P : Clause → Prop} {cs : List Clause} :
    (∀ cl ∈ cs, P cl) ↔ ∀ cap op ts b, Clause.mk cap op ts b ∈ cs → P (.mk cap op ts b) :=
  ⟨fun h cap op ts b hm => h _ hm, fun h cl hm => by obtain ⟨cap, op, ts, b⟩ := cl; exact h _ _ _ _ hm⟩

theorem exists_clause {P : Clause → Prop} {cs : List Clause} :
    (∃ cl ∈ cs, P cl) ↔ ∃ cap op ts b, Clause.mk cap op ts b ∈ cs ∧ P (.mk cap op ts b) :=
  ⟨fun ⟨cl, hm, h⟩ => by obtain ⟨cap, op, ts, b⟩ := cl; exact ⟨_, _, _, _, hm, h⟩,
   fun ⟨_, _, _, _, hm, h⟩ => ⟨_, hm, h⟩⟩

theorem clausesShape_iff : clausesShape sig caps cs = true ↔
    ((∀ cap ∈ caps, ∃ d ∈ sig.capabilities, d.name = cap) ∧
    (∀ cap op ts b, Clause.mk cap op ts b ∈ cs → cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params) ∧
    (∀ cap ∈ caps, ∀ op o, OperationAt sig cap op o → ∃ b, Clause.mk cap op o.params b ∈ cs)) ∧
    (Clauses.keys cs).Nodup := by
  simp only [clausesShape, Bool.and_eq_true, List.all_eq_true, List.any_eq_true, decide_eq_true_eq,
    Bool.or_eq_true, Bool.not_eq_true', decide_eq_false_iff_not, memb_iff]
  rw [forall_clause]
  simp only [OperationAt, Bool.and_eq_true, List.any_eq_true, decide_eq_true_eq, memb_iff]
  constructor
  · rintro ⟨⟨⟨h1, h2⟩, h3⟩, h4⟩
    refine ⟨⟨h1, fun cap op ts b hm => ?_, ?_⟩, h4⟩
    · obtain ⟨hc, d, hd, hn, o, ho, hon, rfl⟩ := h2 cap op ts b hm
      exact ⟨hc, o, ⟨d, hd, hn, ho, hon⟩, rfl⟩
    · rintro cap hc op o ⟨d, hd, rfl, ho, rfl⟩
      rcases h3 _ hc d hd with h | h
      · exact absurd rfl h
      · obtain ⟨cl, hm, he⟩ := h o ho
        obtain ⟨cap', op', ts, b⟩ := cl
        simp only [Bool.and_eq_true, decide_eq_true_eq] at he
        obtain ⟨⟨rfl, rfl⟩, rfl⟩ := he
        exact ⟨b, hm⟩
  · rintro ⟨⟨h1, h2, h3⟩, h4⟩
    refine ⟨⟨⟨h1, fun cap op ts b hm => ?_⟩, fun cap hc d hd => ?_⟩, h4⟩
    · obtain ⟨hc, o, ⟨d, hd, hn, ho, hon⟩, rfl⟩ := h2 cap op ts b hm
      exact ⟨hc, d, hd, hn, o, ho, hon, rfl⟩
    · by_cases hn : d.name = cap
      · refine .inr fun o ho => ?_
        obtain ⟨b, hm⟩ := h3 cap hc o.name o ⟨d, hd, hn, ho, rfl⟩
        exact ⟨_, hm, by simp⟩
      · exact .inl hn

@[simp] theorem memb_eq_false {α : Type} [DecidableEq α] {x : α} {l : List α} : memb x l = false ↔ x ∉ l := by
  rw [← Bool.not_eq_true, memb_iff]

/-! Erased terms carry no run-time frames. -/

mutual
theorem AVal.erase_frameFree : ∀ v : AVal, v.erase.FrameFree
  | .var _ _ _ | .tag _ | .cap _ _ _ _ => trivial
  | .tuple _ vs => AVals.erase_frameFree vs
  | .thunk _ _ b => AComp.erase_frameFree b
  | .roll _ _ _ v | .unroll _ _ _ v => AVal.erase_frameFree v
theorem AVals.erase_frameFree : ∀ vs : List AVal, Vals.FrameFree (AVals.erase vs)
  | [] => trivial
  | v :: vs => ⟨AVal.erase_frameFree v, AVals.erase_frameFree vs⟩
theorem AComp.erase_frameFree : ∀ c : AComp, FrameFree c.erase
  | .var _ _ _ => trivial
  | .ret v | .force _ _ v | .drop v | .abortAt _ _ v => AVal.erase_frameFree v
  | .letE _ _ c b => ⟨AComp.erase_frameFree c, AComp.erase_frameFree b⟩
  | .fn _ _ _ _ _ b => AComp.erase_frameFree b
  | .app _ _ _ _ _ f vs cs => ⟨AComp.erase_frameFree f, AVals.erase_frameFree vs, AComps.erase_frameFree cs⟩
  | .global _ _ _ caps => AVals.erase_frameFree caps
  | .bundle _ fs => AFields.erase_frameFree fs
  | .bundleApp _ _ _ c _ => AComp.erase_frameFree c
  | .matchE _ _ _ _ v cs => ⟨AVal.erase_frameFree v, ACases.erase_frameFree cs⟩
  | .dup _ _ v b => ⟨AVal.erase_frameFree v, AComp.erase_frameFree b⟩
  | .handler _ _ _ cs => AClauses.erase_frameFree cs
  | .withE _ _ _ k => ABlock.erase_frameFree k
  | .perform _ _ _ c _ vs | .performBot c _ vs => ⟨AVal.erase_frameFree c, AVals.erase_frameFree vs⟩
  | .globalBot _ _ caps => AVals.erase_frameFree caps
theorem AComps.erase_frameFree : ∀ cs : List AComp, Comps.FrameFree (AComps.erase cs)
  | [] => trivial
  | c :: cs => ⟨AComp.erase_frameFree c, AComps.erase_frameFree cs⟩
theorem AFields.erase_frameFree : ∀ fs : List AField, Fields.FrameFree (AFields.erase fs)
  | [] => trivial
  | .mk _ _ c :: fs => ⟨AComp.erase_frameFree c, AFields.erase_frameFree fs⟩
theorem ACases.erase_frameFree : ∀ cs : List ACase, Cases.FrameFree (ACases.erase cs)
  | [] => trivial
  | .mk _ b :: cs => ⟨AComp.erase_frameFree b, ACases.erase_frameFree cs⟩
theorem AClauses.erase_frameFree : ∀ cs : List AClause, Clauses.FrameFree (AClauses.erase cs)
  | [] => trivial
  | .mk _ _ _ l b :: cs => ⟨Comp.frameFree_unlabel _ l (AComp.erase_frameFree b), AClauses.erase_frameFree cs⟩
theorem ABlock.erase_frameFree : ∀ k : ABlock, Block.FrameFree (ABlock.erase k)
  | .body b => AComp.erase_frameFree b
  | .bind _ h k => ⟨AComp.erase_frameFree h, ABlock.erase_frameFree k⟩
end

/-! Soundness: every accepted term is typed by `CompTy` at its head type and locality. -/

theorem CWF.suffix (h : m <:+ m') : CWF m B r → CWF m' B r := CWF.caps fun _ hc => h.subset hc

theorem nilOr_suffix {α : Type} (xs : List α) (m : Scope) : nilOr xs m <:+ m := by
  cases xs
  · exact List.nil_suffix
  · exact List.suffix_refl _

theorem wideV_sound (hv : ValTy sig s A Γ Δ v q mq) (h : wideV s q mq t m = true) :
    ValTy sig s A Γ Δ v t m := by
  simp only [wideV, Bool.and_eq_true, decide_eq_true_eq, subV_iff_SubV, vwf_iff] at h
  obtain ⟨⟨⟨hs, hm⟩, hms⟩, hw⟩ := h
  exact .sub hv hs hw hm hms

section
variable {sig : Signature} (hsig : sig.WellFormed) (hst : SigFormed sig)
include hsig hst

theorem op_closed (ho : OperationAt sig cap op o) : VWFs [] [] o.params ∧ VWF [] [] o.result := by
  obtain ⟨d, hd, _, ho, _⟩ := ho
  exact (hsig.2.2 d hd).2.1 o ho

mutual
theorem okV_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext} (v : AVal),
    okV sig s A Γ Δ v = true → ValTy sig s A Γ Δ v.erase v.ty v.loc
  | _, _, _, _, .var i t m, h => by
    simp only [okV, Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq, vwf_iff] at h
    obtain ⟨⟨hi, hm⟩ | ⟨⟨hp, rfl⟩, hi⟩, hw⟩ := h
    · exact .var hi hm hw
    · obtain ⟨⟨t', k⟩, hik, he⟩ := Option.map_eq_some_iff.mp hi
      simp only at he; subst he
      exact .plainVar hik hp hw
  | _, _, _, _, .tag _, _ => .tag
  | _, _, _, _, .tuple m vs, h => by
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨hn, hm⟩, hvs⟩ := h
    have := okVs_sound vs hm hvs
    rw [hn] at this
    exact .tuple this
  | _, A, _, _, .thunk m r b, h => by
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq, cwf_iff] at h
    obtain ⟨⟨⟨hm, hw⟩, hb⟩, hwd⟩ := h
    have hb' := (wideC_iff.mp hwd).cast (okC_sound b hb)
    rw [← restrict_eq] at hb'
    exact .thunk hm hw hb'
  | _, _, _, _, .roll x t m v, h => by
    simp only [okV, Bool.and_eq_true, vwf_iff] at h
    obtain ⟨⟨hw, hv⟩, hwd⟩ := h
    exact .roll hw (wideV_sound (okV_sound v hv) hwd)
  | _, _, _, _, .unroll x t m v, h => by
    simp only [okV, Bool.and_eq_true, vwf_iff] at h
    obtain ⟨⟨hv, hwd⟩, hw⟩ := h
    have hv' := wideV_sound (okV_sound v hv) hwd
    exact .unroll hv' hv'.regular hw
  | _, _, _, _, .cap l a c m, h => by
    simp only [okV, Bool.and_eq_true, memb_iff, decide_eq_true_eq] at h
    exact .cap h.1 h.2
theorem okVs_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext} {m : Scope}
    (vs : List AVal), m <:+ s → okVs sig s A Γ Δ m vs = true →
      ValsTy sig s A Γ Δ (AVals.erase vs) (AVals.ty vs) (nilOr vs m)
  | _, _, _, _, _, [], _, _ => .nil
  | _, _, _, _, _, v :: vs, hm, h => by
    simp only [okVs, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨hv, hl⟩, hvs⟩ := h
    have hv' := okV_sound v hv
    exact .cons (.sub hv' .refl (VWF.suffix hl hv'.regular) hl hm) (okVs_sound vs hm hvs) (nilOr_suffix _ _)
theorem checkVs_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext}
    (vs : List AVal) (ts : List VTy) (m : Scope), checkVs sig s A Γ Δ vs ts m = true →
      ValsTy sig s A Γ Δ (AVals.erase vs) ts (nilOr vs m)
  | _, _, _, _, [], [], _, _ => .nil
  | _, _, _, _, v :: vs, t :: ts, m, h => by
    simp only [checkVs, Bool.and_eq_true] at h
    obtain ⟨⟨hv, hw⟩, hvs⟩ := h
    exact .cons (wideV_sound (okV_sound v hv) hw) (checkVs_sound vs ts m hvs) (nilOr_suffix _ _)
  | _, _, _, _, [], _ :: _, _, h | _, _, _, _, _ :: _, [], _, h => by simp [checkVs] at h
theorem okC_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext} {es : EffectSet}
    (c : AComp), okC sig s A Γ Δ es c = true → CompTy sig s A Γ Δ es c.erase c.ty c.loc
  | _, _, _, Δ, _, .var i r sc, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, effInclb_iff, cwf_iff] at h
    obtain ⟨⟨⟨hl, hi⟩, he⟩, hw⟩ := h
    exact .var hl hi he hw
  | _, _, _, _, _, .ret v, h => by
    simp only [okC] at h
    exact .ret (okV_sound v h)
  | _, _, _, _, _, .letE t m c b, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hw⟩, hb⟩ := h
    exact .letE ((wideC_iff.mp hw).cast (okC_sound c hc)) (okC_sound b hb)
  | _, _, _, _, _, .force r m v, h => by
    simp only [okC, Bool.and_eq_true] at h
    exact .force (wideV_sound (okV_sound v h.1) h.2)
  | _, A, _, _, _, .fn m fs vs cs r b, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, cwf_iff] at h
    obtain ⟨⟨⟨hm, hw⟩, hb⟩, hwd⟩ := h
    have hb' := (wideC_iff.mp hwd).cast (okC_sound b hb)
    rw [← restrict_eq] at hb'
    exact .fn hm hw hb' (List.suffix_refl _)
  | _, _, _, _, _, .app fs ts rs r m f vs cs, h => by
    simp only [okC, Bool.and_eq_true, effInclb_iff] at h
    obtain ⟨⟨⟨⟨hf, hw⟩, he⟩, hvs⟩, hcs⟩ := h
    exact .app ((wideC_iff.mp hw).cast (okC_sound f hf)) he (checkVs_sound vs ts _ hvs)
      (checkCs_sound cs rs _ hcs)
  | _, _, _, _, _, .global f refs m caps, h => by
    simp only [okC, Bool.and_eq_true, memb_iff, decide_eq_true_eq, inclb_iff, cwf_iff] at h
    obtain ⟨⟨⟨⟨⟨hf, hr⟩, hn⟩, hc⟩, hi⟩, hw⟩ := h
    have hc' := checkVs_sound caps _ m hc
    rw [hn] at hc'
    exact .global hf hr hc' hi hw
  | _, _, _, _, _, .bundle m fs, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨hn, hfs⟩, hnd⟩ := h
    have hfs' := okFields_sound fs hfs
    rw [hn] at hfs'
    exact .bundle hfs' hnd
  | _, _, _, _, _, .bundleApp ts r m c tag, h => by
    simp only [okC, Bool.and_eq_true, memb_iff] at h
    obtain ⟨⟨hc, hw⟩, hm⟩ := h
    exact .bundleApp ((wideC_iff.mp hw).cast (okC_sound c hc)) hm
  | _, _, _, _, _, .matchE t mv r m v cs, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, cwf_iff] at h
    obtain ⟨⟨⟨⟨⟨hv, hs⟩, hcov⟩, hn⟩, hcs⟩, hw⟩ := h
    have hcs' := okCases_sound cs hcs
    rw [hn] at hcs'
    exact .matchE (wideV_sound (okV_sound v hv) hs) ((exhaustive_iff _ _).mpr hcov) hcs' hw
  | _, _, _, _, _, .dup t mv v b, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨hv, hs⟩, hb⟩ := h
    exact .dup (wideV_sound (okV_sound v hv) hs) (okC_sound b hb)
  | _, _, _, _, _, .drop v, h => by
    simp only [okC] at h
    exact .drop (okV_sound v h)
  | _, A, _, _, _, .handler r caps m cs, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff] at h
    obtain ⟨⟨⟨⟨hm, hw⟩, hn⟩, hshape⟩, hcs⟩ := h
    obtain ⟨⟨h1, h2, h3⟩, h5⟩ := clausesShape_iff.mp hshape
    obtain ⟨L, h4⟩ := okClauses_sound cs hcs
    rw [← restrict_eq] at h4
    exact .handler hm hw hn (.mk L (fun _ _ => m) h1 h2 h3 (fun _ _ => List.suffix_refl _)
      (fun cap op o b _ ho hm l hl hls => h4 cap op o b ho hm l hl hls) h5)
  | s, A, Γ, Δ, es, .withE r m l0 k, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, Bool.not_eq_true', memb_eq_false, vwf_iff] at h
    obtain ⟨⟨⟨⟨hw, hn⟩, hm⟩, hfresh⟩, hk⟩ := h
    refine .withE (checkLabels s A Γ Δ es ++ (ABlock.erase k).labels) hw hn hm fun l hl _ => ?_
    exact block_transport hsig hst hw hm (okBlock_sound k hk) (ABlock.erase_frameFree k) hfresh hl
  | _, _, _, _, _, .perform ref o m c op vs, h => by
    simp only [okC, Bool.and_eq_true, vwf_iff] at h
    obtain ⟨⟨⟨⟨hc, hs⟩, ho⟩, hvs⟩, hr⟩ := h
    exact .perform (wideV_sound (okV_sound c hc) hs) (opAt_iff.mp ho) (checkVs_sound vs _ _ hvs) hr
  | _, A, _, _, _, .abortAt l mv v, h => by
    simp only [okC] at h
    split at h
    · rename_i r mb hl
      simp only [Bool.and_eq_true, memb_iff, decide_eq_true_eq] at h
      obtain ⟨⟨⟨hm, hv⟩, hs⟩, hmv⟩ := h
      exact .abortAt hl hm (wideV_sound (okV_sound v hv) hs) hmv
    · cases h
  | _, _, _, _, _, .performBot c op vs, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hs⟩, hvs⟩ := h
    exact .performBot (wideV_sound (okV_sound c hc) hs) (okVs_sound vs (List.suffix_refl _) hvs)
  | _, _, _, _, _, .globalBot f ts caps, h => by
    simp only [okC, Bool.and_eq_true, memb_iff, decide_eq_true_eq, List.all_eq_true,
      VTy.botOrCap_iff] at h
    obtain ⟨⟨⟨⟨hf, hn⟩, hts⟩, hb⟩, hc⟩ := h
    exact .globalBot hf (checkVs_sound caps ts _ hc) hn hts hb
theorem checkCs_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext}
    (cs : List AComp) (rs : List CTy) (m : Scope), checkCs sig s A Γ Δ cs rs m = true →
      CompsTy sig s A Γ Δ (AComps.erase cs) rs (nilOr cs m)
  | _, _, _, _, [], [], _, _ => .nil
  | _, _, _, _, c :: cs, r :: rs, m, h => by
    simp only [checkCs, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hw⟩, hcs⟩ := h
    exact .cons ((wideC_iff.mp hw).cast (okC_sound c hc)) (checkCs_sound cs rs m hcs) (nilOr_suffix _ _)
  | _, _, _, _, [], _ :: _, _, h | _, _, _, _, _ :: _, [], _, h => by simp [checkCs] at h
theorem okFields_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext}
    {es : EffectSet} {m : Scope} (fs : List AField), okFields sig s A Γ Δ es m fs = true →
      FieldsTy sig s A Γ Δ es (AFields.erase fs) (AFields.types fs) (nilOr fs m)
  | _, _, _, _, _, _, [], _ => .nil
  | _, _, _, _, _, _, .mk _ r c :: fs, h => by
    simp only [okFields, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hw⟩, hfs⟩ := h
    exact .cons ((wideC_iff.mp hw).cast (okC_sound c hc)) (okFields_sound fs hfs) (nilOr_suffix _ _)
theorem okCases_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext}
    {es : EffectSet} {t : VTy} {mv : Scope} {r : CTy} {m : Scope} (cs : List ACase),
    okCases sig s A Γ Δ es t mv r m cs = true → CasesTy sig s A Γ Δ es t mv (ACases.erase cs) r (nilOr cs m)
  | _, _, _, _, _, _, _, _, _, [], _ => .nil
  | _, _, _, _, _, _, _, _, _, .mk p b :: cs, h => by
    simp only [okCases, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hp, hb⟩, hw⟩, hcs⟩ := h
    exact .cons (casePattern?_iff.mp hp) ((wideC_iff.mp hw).cast (okC_sound b hb)) (okCases_sound cs hcs)
      (nilOr_suffix _ _)
theorem okClauses_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext}
    {es : EffectSet} {r : VTy} (cs : List AClause), okClauses sig s A Γ Δ es r cs = true →
      ∃ L : List Nat, ∀ cap op o b, OperationAt sig cap op o → Clause.mk cap op o.params b ∈ AClauses.erase cs →
        ∀ l, l ∉ L → l ∉ Scope.labels s →
          CompTy sig (.abort l :: s) ((l, (r, s)) :: A) (o.params.map (·, .abort l :: s) ++ Γ) Δ es
            (b.labelAbort l) (.ret o.result) s
  | _, _, _, _, _, _, [], _ => ⟨[], fun _ _ _ _ _ hm => by cases hm⟩
  | s, A, Γ, Δ, es, r, .mk cap op ts l0 b :: cs, h => by
    simp only [okClauses, Bool.and_eq_true, Bool.not_eq_true', memb_eq_false, List.all_eq_true,
      Bool.or_eq_true, decide_eq_true_eq, Bool.not_eq_true', decide_eq_false_iff_not] at h
    obtain ⟨⟨hfresh, hops⟩, hcs⟩ := h
    obtain ⟨L, hL⟩ := okClauses_sound cs hcs
    refine ⟨checkLabels s A Γ Δ es ++ r.labels ++ (b.erase.unlabel l0).labels ++ L, ?_⟩
    intro cap' op' o b' ho hm l hl hls
    simp only [List.mem_append, not_or] at hl
    simp only [AClauses.erase, List.mem_cons] at hm
    rcases hm with he | hm
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, hts, rfl⟩ := he
      obtain ⟨d, hd, hdn, hod, hon⟩ := ho
      have hok := hops d hd
      rcases hok with hn | hok
      · exact absurd hdn hn
      · rcases hok o hod with hno | ⟨hb, hwd⟩
        · simp only [Bool.not_eq_true', Bool.and_eq_false_iff, decide_eq_false_iff_not] at hno
          rcases hno with hno | hno
          · exact absurd hon hno
          · exact absurd hts hno
        · have hty := (wideC_iff.mp hwd).cast (okC_sound b hb)
          have hcl := op_closed hsig hst ⟨d, hd, hdn, hod, hon⟩
          have hst' : (b.erase.unlabel l0).labelAbort l0 = b.erase :=
            Comp.labelAbort_unlabel _ l0 (CompTy.stable l0 hty)
          rw [← hst'] at hty
          exact clause_transport hsig hst hcl.1 hcl.2 hty (by rw [hst']; exact AComp.erase_frameFree b)
            (by simpa only [List.mem_append, not_or] using hfresh) (by simp only [List.mem_append, not_or]; exact hl.1)
    · exact hL _ _ _ _ ho hm l hl.2 hls
theorem okBlock_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext}
    {es : EffectSet} {l : Nat} {r : VTy} {m : Scope} (k : ABlock), okBlock sig s A Γ Δ es l r m k = true →
      BlockTy sig [] s A Γ Δ es l r m (ABlock.erase k)
  | _, _, _, _, _, _, _, _, .body b, h => by
    simp only [okBlock, Bool.and_eq_true] at h
    exact .body ((wideC_iff.mp h.2).cast (okC_sound b h.1))
  | _, _, _, _, _, _, _, _, .bind ns hd k, h => by
    simp only [okBlock, Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨⟨hh, hw⟩, hfit⟩, hk⟩ := h
    have hh' := (wideC_iff.mp hw).cast (okC_sound hd hh)
    exact .bind hh' hh'.locality hfit (okBlock_sound k hk)
end
end

end Lumo.Soundness.Unified
