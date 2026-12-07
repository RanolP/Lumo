import Lumo.Soundness.UnifiedCheckerComplete
import Lumo.Soundness.UnifiedLattice
import Lumo.Soundness.UnifiedPatterns

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! Type inference for unannotated LTIR. `inferC` builds the annotated term that the checker
`okC` accepts: it picks each locality (thunk and function captures, handler scopes) as the
shortest suffix of the scope that works, binds each variable at the principal type of what
it binds, and joins match branches. `infer` returns a term only when `okC` accepts it, so it
is sound by `okC_sound`. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/-- The suffixes of a scope, shortest first. -/
def Scope.tailsUp : Scope → List Scope
  | [] => [[]]
  | r :: s => Scope.tailsUp s ++ [r :: s]

/-- The capability a value type stands for: `some none` for `bot_v`, which is no capability. -/
def VTy.capOf : VTy → Option (Option CapRef)
  | .cap c => some (some c)
  | .bot_v => some none
  | .union a b => match a.capOf, b.capOf with
    | some none, x => x
    | x, some none => x
    | some (some c), some (some d) => if c = d then some (some c) else none
    | _, _ => none
  | _ => none

/-- The recursive type a value type unrolls: `bot_v` unrolls to `bot_v`. -/
def VTy.muOf : VTy → Option (String × VTy)
  | .mu x t => some (x, t)
  | .bot_v => some ("", .bot_v)
  | .union a b => match a.muOf, b.muOf with
    | some (x, t), some (y, u) =>
      if (x, t) = ("", .bot_v) then some (y, u)
      else if (y, u) = ("", .bot_v) ∨ (x, t) = (y, u) then some (x, t) else none
    | _, _ => none
  | _ => none

/-- The computation a value type forces: `bot_v` forces nothing that runs. -/
def VTy.thunkOf : VTy → Option CTy
  | .thunk r => some r
  | .bot_v => some .bot_c
  | .union a b => match a.thunkOf, b.thunkOf with
    | some r, some q => joinC r q
    | _, _ => none
  | _ => none

/-- The type of a capability argument: `bot_v` when it stands for no capability. -/
def VTy.ofCap : Option CapRef → VTy
  | some c => .cap c
  | none => .bot_v

/-- The result type of a handler type. -/
def CTy.handlerResult? : CTy → Option VTy
  | .handler r _ => some r
  | _ => none

/-- A function, or `bot_c`, whose type records effects; any other computation performs nothing. -/
def CTy.hasEffects : CTy → Bool
  | .fn _ _ _ _ | .bot_c => true
  | _ => false

/-- The value a computation type returns: `bot_c` returns nothing. -/
def CTy.retOf : CTy → Option VTy
  | .ret t => some t
  | .bot_c => some .bot_v
  | _ => none

/-- A computation argument's type when the callee never runs: a function or `bot_c` is typed at
the effects `E` it was inferred under; any other type performs nothing. -/
def CTy.atEffects (E : EffectSet) : CTy → CTy
  | .fn _ vs cs r => .fn E vs cs r
  | .bot_c => .fn E [] [] .bot_c
  | r => r

/-- The locality a computation reaches: a global result reaches the global locality. -/
def AComp.effLoc (a : AComp) : Scope := if a.ty.global then [] else a.loc

def joinAll : List CTy → Option CTy
  | [] => some .bot_c
  | r :: rs => (joinAll rs).bind (joinC r)

def findOp (sig : Signature) (cap op : String) : Option Operation :=
  (sig.capabilities.find? (·.name = cap)).bind fun d => d.operations.find? (·.name = op)

def findClauseOp (sig : Signature) (cap op : String) (ts : List VTy) : Option Operation :=
  (findOp sig cap op).bind fun o => if o.params = ts then some o else none

def Clause.cap : Clause → String
  | .mk cap _ _ _ => cap

def AFields.comps : List AField → List AComp
  | [] => []
  | .mk _ _ c :: fs => c :: AFields.comps fs

def ACases.comps : List ACase → List AComp
  | [] => []
  | .mk _ c :: cs => c :: ACases.comps cs

def ABindings.handlers : List ABinding → List AComp
  | [] => []
  | .mk _ h :: bs => h :: ABindings.handlers bs

/-- The labels of the variables' types. A boundary chosen for a block or clause avoids them;
the rest of what the checker's freshness test covers (scopes, localities, effects, the abort
environment, the term) is collected once, in the list `L` that inference threads down. -/
def ctxTypeLabels (Γ : ValueContext) (Δ : ComputationContext) : List Nat :=
  (Γ.map Prod.fst).flatMap VTy.labels ++ (Δ.map Prod.snd).flatMap CTy.labels

/-- The node `mk m` at the shortest locality `m` (a suffix of the scope) the checker accepts.
Every locality annotation is chosen this way, so the one a typing derivation uses is never
shorter than the chosen one. -/
def pick {α : Type} (s : Scope) (ok : Scope → Bool) (mk : Scope → α) : Option α :=
  ((Scope.tailsUp s).find? ok).map mk

theorem pick_some {α : Type} {s : Scope} {ok : Scope → Bool} {mk : Scope → α} {a : α} (h : pick s ok mk = some a) : ∃ m, ok m = true ∧ a = mk m := by
  obtain ⟨m, hm, rfl⟩ := Option.map_eq_some_iff.mp h
  exact ⟨m, List.find?_some hm, rfl⟩

/-- Rename aborts to a clause boundary when there is one. -/
def Comp.labelAbortOpt : Option Nat → Comp → Comp
  | none, c => c
  | some l, c => c.labelAbort l

mutual
def inferV (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → Val → Option AVal
  | _, _, Γ, _, .var i => match Γ[i]? with
    | some (t, m) => some (.var i t (if t.plain then [] else m))
    | none => none
  | _, _, _, _, .tag n => some (.tag n)
  | s, A, Γ, Δ, .tuple vs => (inferVs sig L ab s A Γ Δ vs).bind fun avs =>
      pick s (fun m => okV sig s A Γ Δ (.tuple m avs)) (.tuple · avs)
  | s, A, Γ, Δ, .thunk b => (Scope.tailsUp s).findSome? fun m =>
      (inferC sig L ab m (restrictb A m) Γ Δ (Scope.capabilities m) b).bind fun a =>
        let cand := AVal.thunk m a.ty a
        if okV sig s A Γ Δ cand then some cand else none
  | s, A, Γ, Δ, .roll x t w => (inferV sig L ab s A Γ Δ w).bind fun aw =>
      pick s (fun m => okV sig s A Γ Δ (.roll x t m aw)) (.roll x t · aw)
  | s, A, Γ, Δ, .unroll w => (inferV sig L ab s A Γ Δ w).bind fun aw =>
      aw.ty.muOf.bind fun (x, t) => pick s (fun m => okV sig s A Γ Δ (.unroll x t m aw)) (.unroll x t · aw)
  | s, A, Γ, Δ, .cap l a c => pick s (fun m => okV sig s A Γ Δ (.cap l a c m)) (.cap l a c)
def inferVs (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Val → Option (List AVal)
  | _, _, _, _, [] => some []
  | s, A, Γ, Δ, v :: vs => (inferV sig L ab s A Γ Δ v).bind fun a =>
      (inferVs sig L ab s A Γ Δ vs).map (a :: ·)
def inferC (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → Comp → Option AComp
  | _, _, _, Δ, _, .var i => match Δ[i]? with
    | some (sc, r) => some (.var i r sc)
    | none => none
  | s, A, Γ, Δ, _, .ret v => (inferV sig L ab s A Γ Δ v).map .ret
  | s, A, Γ, Δ, es, .letE c b => (inferC sig L ab s A Γ Δ es c).bind fun ac =>
      ac.ty.retOf.bind fun t =>
        (inferC sig L ab s A ((t, ac.effLoc) :: Γ) Δ es b).map fun ab' => .letE t ac.effLoc ac ab'
  | s, A, Γ, Δ, es, .force v => (inferV sig L ab s A Γ Δ v).bind fun av =>
      av.ty.thunkOf.bind fun r => pick s (fun m => okC sig s A Γ Δ es (.force r m av)) (.force r · av)
  | s, A, Γ, Δ, es, .fn fs vs cs b => (Scope.tailsUp s).findSome? fun m =>
      (inferC sig L ab (.call 0 :: Scope.shift m) (shiftAbortEnv (restrictb A m)) (enterValues m vs Γ)
        (enterContext m cs Δ) fs b).bind fun a =>
        let cand := AComp.fn m fs vs cs a.ty a
        if okC sig s A Γ Δ es cand then some cand else none
  | s, A, Γ, Δ, es, .app f vs cs => (inferC sig L ab s A Γ Δ es f).bind fun af =>
      (inferVs sig L ab s A Γ Δ vs).bind fun avs =>
        match af.ty with
        | .fn fs ts rs r => (inferArgsAt sig L ab s A Γ Δ cs rs).map fun acs =>
            .app fs ts rs r af.loc af avs acs
        | .bot_c => (inferArgs sig L ab s A Γ Δ cs).map fun acs =>
            .app [] (avs.map AVal.ty) (acs.map fun a => a.ty.atEffects (Scope.capabilities s)) .bot_c
              s af avs acs
        | _ => none
  | s, A, Γ, Δ, es, .global n caps => (sig.functions.find? (·.name = n)).bind fun f =>
      (inferVs sig L ab s A Γ Δ caps).bind fun acs =>
        ((acs.map fun a : AVal => a.ty.capOf).mapM id).bind fun ks =>
          if ks.all Option.isSome then
            pick s (fun m => okC sig s A Γ Δ es (.global f (ks.filterMap id) m acs))
              (.global f (ks.filterMap id) · acs)
          else some (.globalBot f (ks.map VTy.ofCap) acs)
  | s, A, Γ, Δ, es, .bundle fs => (inferFields sig L ab s A Γ Δ es fs).bind fun afs =>
      pick s (fun m => okC sig s A Γ Δ es (.bundle m afs)) (.bundle · afs)
  | s, A, Γ, Δ, es, .bundleApp c tag => (inferC sig L ab s A Γ Δ es c).bind fun ac =>
      match ac.ty with
      | .bundle ts => (ts.lookup tag).map fun r => .bundleApp ts r ac.loc ac tag
      | .bot_c => some (.bundleApp [(tag, .bot_c)] .bot_c ac.loc ac tag)
      | _ => none
  | s, A, Γ, Δ, es, .matchE v bs => (inferV sig L ab s A Γ Δ v).bind fun av =>
      (inferCases sig L ab s A Γ Δ es av.ty av.loc bs).bind fun acs =>
        (joinAll (ACases.comps acs |>.map AComp.ty)).bind fun r =>
          pick s (fun m => okC sig s A Γ Δ es (.matchE av.ty av.loc r m av acs)) (.matchE av.ty av.loc r · av acs)
  | s, A, Γ, Δ, es, .dup v b => (inferV sig L ab s A Γ Δ v).bind fun av =>
      (inferC sig L ab s A ((av.ty, av.loc) :: Γ) Δ es b).map fun ab' => .dup av.ty av.loc av ab'
  | s, A, Γ, Δ, _, .drop v => (inferV sig L ab s A Γ Δ v).map .drop
  | s, A, Γ, Δ, es, .handler r cs => (Scope.tailsUp s).findSome? fun m =>
      (inferClauses sig L m (restrictb A m) Γ Δ es r cs).bind fun acs =>
        let cand := AComp.handler r (cs.map Clause.cap).eraseDups m acs
        if okC sig s A Γ Δ es cand then some cand else none
  | s, A, Γ, Δ, es, .withE bs b => (inferBindings sig L ab s A Γ Δ es bs).bind fun abs =>
      let ns := Bindings.names bs
      let l := freshLabel (L ++ ctxTypeLabels Γ Δ ++ b.labels)
      let s' := capScope l ns ++ s
      (inferC sig (l :: L) ab s' A ((capTypes l ns).map (·, s') ++ Γ) Δ (capRefs l ns ++ es) b).bind fun ab' =>
        let hr := (ABindings.handlers abs).findSome? fun h => h.ty.handlerResult?
        (hr.orElse fun _ => ab'.ty.retOf).bind fun r =>
          pick s (fun m => okC sig s A Γ Δ es (.withE r m l abs ab')) (.withE r · l abs ab')
  | s, A, Γ, Δ, _, .perform v op vs => (inferV sig L ab s A Γ Δ v).bind fun av =>
      (inferVs sig L ab s A Γ Δ vs).bind fun avs =>
        av.ty.capOf.bind fun k => match k with
          | some ref => (findOp sig ref.cap op).map fun o => .perform ref o av.loc av op avs
          | none => some (.performBot av op avs)
  | s, A, Γ, Δ, es, .abort w => ab.bind fun l => (inferV sig L ab s A Γ Δ w).bind fun aw =>
      pick s (fun m => okC sig s A Γ Δ es (.abortAt l m aw)) (.abortAt l · aw)
  | s, A, Γ, Δ, es, .abortAt l w => (inferV sig L ab s A Γ Δ w).bind fun aw =>
      pick s (fun m => okC sig s A Γ Δ es (.abortAt l m aw)) (.abortAt l · aw)
  | _, _, _, _, _, .frame _ _ _ _ => none
/-- Computation arguments checked against known parameter types, each under its own effects. -/
def inferArgsAt (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Comp → List CTy → Option (List AComp)
  | _, _, _, _, [], [] => some []
  | s, A, Γ, Δ, c :: cs, r :: rs => (inferC sig L ab s A Γ Δ r.effects c).bind fun a =>
      (inferArgsAt sig L ab s A Γ Δ cs rs).map (a :: ·)
  | _, _, _, _, _, _ => none
/-- Computation arguments of a callee that never runs. Each is inferred under every capability
in scope; a function (or `bot_c`) is then typed at those effects, and any other argument, which
performs nothing, is inferred again under no effects. -/
def inferArgs (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Comp → Option (List AComp)
  | _, _, _, _, [] => some []
  | s, A, Γ, Δ, c :: cs => (inferC sig L ab s A Γ Δ (Scope.capabilities s) c).bind fun a =>
      (if a.ty.hasEffects then some a else inferC sig L ab s A Γ Δ [] c).bind fun a' => (inferArgs sig L ab s A Γ Δ cs).map (a' :: ·)
def inferFields (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → List (String × Comp) →
      Option (List AField)
  | _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, (tag, c) :: fs => (inferC sig L ab s A Γ Δ es c).bind fun a =>
      (inferFields sig L ab s A Γ Δ es fs).map (.mk tag a.ty a :: ·)
def inferCases (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → VTy → Scope →
      List (Pat × Comp) → Option (List ACase)
  | _, _, _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, t, mv, (p, b) :: bs =>
      (inferC sig L ab s A ((patternBindings p t).map (·, mv) ++ Γ) Δ es b).bind fun a =>
        (inferCases sig L ab s A Γ Δ es t mv bs).map (.mk p a :: ·)
/-- Clauses in the handler's scope `s`. Each body is inferred at a fresh boundary, where its
aborts land. -/
def inferClauses (sig : Signature) (L : List Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → VTy → List Clause →
      Option (List AClause)
  | _, _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, r, .mk cap op ts b :: cs => (findClauseOp sig cap op ts).bind fun o =>
      let l := freshLabel (L ++ ctxTypeLabels Γ Δ ++ r.labels ++ b.labels)
      (inferC sig (l :: L) (some l) (.abort l :: s) ((l, (r, s)) :: A) (o.params.map (·, .abort l :: s) ++ Γ) Δ es
        b).bind fun a => (inferClauses sig L s A Γ Δ es r cs).map (.mk cap op ts l a :: ·)
def inferBindings (sig : Signature) (L : List Nat) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → List Binding →
      Option (List ABinding)
  | _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, .mk ns h :: bs => (inferC sig L ab s A Γ Δ es h).bind fun a =>
      (inferBindings sig L ab s A Γ Δ es bs).map (.mk ns a :: ·)
end

/-- Inference: the annotated term, when the checker accepts it. -/
def infer (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext)
    (es : EffectSet) (c : Comp) : Option AComp :=
  (inferC sig (checkLabels s A Γ Δ es ++ c.labels) none s A Γ Δ es c).filter fun a => okC sig s A Γ Δ es a


/-! The inferred term erases to the input, with aborts renamed to the clause boundary. -/

def Val.labelOpt : Option Nat → Val → Val
  | none, v => v
  | some l, v => v.labelAbort l
def Vals.labelOpt : Option Nat → List Val → List Val
  | none, v => v
  | some l, v => Vals.labelAbort l v
def Comp.labelOpt : Option Nat → Comp → Comp
  | none, v => v
  | some l, v => v.labelAbort l
def Comps.labelOpt : Option Nat → List Comp → List Comp
  | none, v => v
  | some l, v => Comps.labelAbort l v
def Fields.labelOpt : Option Nat → List (String × Comp) → List (String × Comp)
  | none, v => v
  | some l, v => Fields.labelAbort l v
def Cases.labelOpt : Option Nat → List (Pat × Comp) → List (Pat × Comp)
  | none, v => v
  | some l, v => Cases.labelAbort l v
def Bindings.labelOpt : Option Nat → List Binding → List Binding
  | none, v => v
  | some l, v => Bindings.labelAbort l v

macro "erase_close" : tactic => `(tactic| (cases ‹Option Nat› <;> simp_all [Val.labelOpt, Vals.labelOpt,
  Comp.labelOpt, Comps.labelOpt, Fields.labelOpt, Cases.labelOpt, Bindings.labelOpt, Val.labelAbort,
  Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort,
  Bindings.labelAbort, AVal.erase, AVals.erase, AComp.erase, AComps.erase, AFields.erase, ACases.erase,
  ABindings.erase]))

section
variable {sig : Signature}

mutual
theorem inferV_erase : ∀ {L ab s A Γ Δ} (v : Val) {a : AVal}, inferV sig L ab s A Γ Δ v = some a →
    a.erase = Val.labelOpt ab v
  | _, _, _, _, Γ, _, .var i, a, h => by
    simp only [inferV, pick] at h
    split at h
    · cases h; erase_close
    · cases h
  | _, _, _, _, _, _, .tag _, _, h => by simp only [inferV, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, .tuple vs, _, h => by
    simp only [inferV, pick] at h
    obtain ⟨avs, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferVs_erase vs h1
    erase_close
  | _, _, _, _, _, _, .thunk b, _, h => by
    simp only [inferV, pick] at h
    obtain ⟨m, -, h⟩ := List.exists_of_findSome?_eq_some h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    split at h2
    · cases h2
      have := inferC_erase b h1
      erase_close
    · cases h2
  | _, _, _, _, _, _, .roll x t w, _, h => by
    simp only [inferV, pick] at h
    obtain ⟨aw, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase w h1
    erase_close
  | _, _, _, _, _, _, .unroll w, _, h => by
    simp only [inferV, pick] at h
    obtain ⟨aw, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase w h1
    erase_close
  | _, _, _, _, _, _, .cap _ _ _, _, h => by
    simp only [inferV, pick] at h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h
    erase_close
theorem inferVs_erase : ∀ {L ab s A Γ Δ} (vs : List Val) {as : List AVal}, inferVs sig L ab s A Γ Δ vs = some as →
    AVals.erase as = Vals.labelOpt ab vs
  | _, _, _, _, _, _, [], _, h => by simp only [inferVs, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, v :: vs, _, h => by
    simp only [inferVs] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferV_erase v h1
    have e2 := inferVs_erase vs h3
    erase_close
theorem inferC_erase : ∀ {L ab s A Γ Δ es} (c : Comp) {a : AComp}, inferC sig L ab s A Γ Δ es c = some a →
    a.erase = Comp.labelOpt ab c
  | _, _, _, _, _, Δ, _, .var i, _, h => by
    simp only [inferC, pick] at h
    split at h
    · cases h; erase_close
    · cases h
  | _, _, _, _, _, _, _, .ret v, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨_, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    have := inferV_erase v h1
    erase_close
  | _, _, _, _, _, _, _, .letE c b, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨t, -, h3⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨ab', h4, rfl⟩ := Option.map_eq_some_iff.mp h3
    have e1 := inferC_erase c h1
    have e2 := inferC_erase b h4
    erase_close
  | _, _, _, _, _, _, _, .force v, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase v h1
    erase_close
  | _, _, _, _, _, _, _, .fn fs vs cs b, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨m, -, h⟩ := List.exists_of_findSome?_eq_some h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    split at h2
    · cases h2
      have := inferC_erase b h1
      erase_close
    · cases h2
  | _, _, _, _, _, _, _, .app f vs cs, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨af, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨avs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    have e1 := inferC_erase f h1
    have e2 := inferVs_erase vs h3
    split at h4
    · obtain ⟨acs, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
      have e3 := inferArgsAt_erase cs _ h5
      erase_close
    · obtain ⟨acs, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
      have e3 := inferArgs_erase cs h5
      erase_close
    · cases h4
  | _, _, _, _, _, _, _, .global n caps, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨f, hf, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨acs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨ks, -, h5⟩ := Option.bind_eq_some_iff.mp h4
    have hn := List.find?_some hf
    simp only [decide_eq_true_eq] at hn
    have e := inferVs_erase caps h3
    split at h5
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h5
      erase_close
    · cases h5; erase_close
  | _, _, _, _, _, _, _, .bundle fs, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨afs, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferFields_erase fs h1
    erase_close
  | _, _, _, _, _, _, _, .bundleApp c tag, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    have := inferC_erase c h1
    split at h2
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
      erase_close
    · cases h2; erase_close
    · cases h2
  | _, _, _, _, _, _, _, .matchE v bs, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨acs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, h4⟩ := Option.bind_eq_some_iff.mp h4
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e1 := inferV_erase v h1
    have e2 := inferCases_erase bs h3
    erase_close
  | _, _, _, _, _, _, _, .dup v b, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨ab', h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferV_erase v h1
    have e2 := inferC_erase b h3
    erase_close
  | _, _, _, _, _, _, _, .drop v, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨_, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    have := inferV_erase v h1
    erase_close
  | _, _, _, _, _, _, _, .handler r cs, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨m, -, h⟩ := List.exists_of_findSome?_eq_some h
    obtain ⟨acs, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    split at h2
    · cases h2
      have := inferClauses_erase cs h1
      erase_close
    · cases h2
  | _, _, _, _, _, _, _, .withE bs b, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨abs, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨ab', h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, h4⟩ := Option.bind_eq_some_iff.mp h4
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e1 := inferBindings_erase bs h1
    have e2 := inferC_erase b h3
    erase_close
  | _, _, _, _, _, _, _, .perform v op vs, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨avs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨k, -, h5⟩ := Option.bind_eq_some_iff.mp h4
    have e1 := inferV_erase v h1
    have e2 := inferVs_erase vs h3
    split at h5
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h5
      erase_close
    · cases h5; erase_close
  | _, ab, _, _, _, _, _, .abort w, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨l, rfl, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨aw, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h4
    have := inferV_erase w h3
    simp_all [Val.labelOpt, Comp.labelOpt, Comp.labelAbort, AComp.erase]
  | _, _, _, _, _, _, _, .abortAt l w, _, h => by
    simp only [inferC, pick] at h
    obtain ⟨aw, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase w h1
    erase_close
  | _, _, _, _, _, _, _, .frame _ _ _ _, _, h => by simp only [inferC, reduceCtorEq] at h
theorem inferArgsAt_erase : ∀ {L ab s A Γ Δ} (cs : List Comp) (rs : List CTy) {as : List AComp},
    inferArgsAt sig L ab s A Γ Δ cs rs = some as → AComps.erase as = Comps.labelOpt ab cs
  | _, _, _, _, _, _, [], [], _, h => by simp only [inferArgsAt, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, c :: cs, r :: rs, _, h => by
    simp only [inferArgsAt] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase c h1
    have e2 := inferArgsAt_erase cs rs h3
    erase_close
  | _, _, _, _, _, _, [], _ :: _, _, h | _, _, _, _, _, _, _ :: _, [], _, h => by
    simp only [inferArgsAt, reduceCtorEq] at h
theorem inferArgs_erase : ∀ {L ab s A Γ Δ} (cs : List Comp) {as : List AComp},
    inferArgs sig L ab s A Γ Δ cs = some as → AComps.erase as = Comps.labelOpt ab cs
  | _, _, _, _, _, _, [], _, h => by simp only [inferArgs, Option.some.injEq] at h; subst h; erase_close
  | _, ab, _, _, _, _, c :: cs, _, h => by
    simp only [inferArgs] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨a', h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨as, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e2 := inferArgs_erase cs h5
    have e1 : a'.erase = Comp.labelOpt ab c := by
      split at h3
      · cases h3; exact inferC_erase c h1
      · exact inferC_erase c h3
    erase_close
theorem inferFields_erase : ∀ {L ab s A Γ Δ es} (fs : List (String × Comp)) {as : List AField},
    inferFields sig L ab s A Γ Δ es fs = some as → AFields.erase as = Fields.labelOpt ab fs
  | _, _, _, _, _, _, _, [], _, h => by simp only [inferFields, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, _, (tag, c) :: fs, _, h => by
    simp only [inferFields] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase c h1
    have e2 := inferFields_erase fs h3
    erase_close
theorem inferCases_erase : ∀ {L ab s A Γ Δ es t mv} (bs : List (Pat × Comp)) {as : List ACase},
    inferCases sig L ab s A Γ Δ es t mv bs = some as → ACases.erase as = Cases.labelOpt ab bs
  | _, _, _, _, _, _, _, _, _, [], _, h => by simp only [inferCases, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, _, _, _, (p, b) :: bs, _, h => by
    simp only [inferCases] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase b h1
    have e2 := inferCases_erase bs h3
    erase_close
theorem inferClauses_erase : ∀ {L s A Γ Δ es r} (cs : List Clause) {as : List AClause},
    inferClauses sig L s A Γ Δ es r cs = some as → AClauses.erase as = cs
  | _, _, _, _, _, _, _, [], _, h => by simp only [inferClauses, Option.some.injEq] at h; subst h; rfl
  | L, s, A, Γ, Δ, es, r, .mk cap op ts b :: cs, _, h => by
    simp only [inferClauses] at h
    obtain ⟨o, -, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨a, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨as, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e1 := inferC_erase b h3
    have e2 := inferClauses_erase cs h5
    have hl := freshLabel_not_mem (L ++ ctxTypeLabels Γ Δ ++ r.labels ++ b.labels)
    simp only [List.mem_append, not_or] at hl
    simp only [Comp.labelOpt] at e1
    simp only [AClauses.erase, e1, e2, Comp.unlabel_labelAbort b _ hl.2]
theorem inferBindings_erase : ∀ {L ab s A Γ Δ es} (bs : List Binding) {as : List ABinding},
    inferBindings sig L ab s A Γ Δ es bs = some as → ABindings.erase as = Bindings.labelOpt ab bs
  | _, _, _, _, _, _, _, [], _, h => by simp only [inferBindings, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, _, .mk ns hd :: bs, _, h => by
    simp only [inferBindings] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase hd h1
    have e2 := inferBindings_erase bs h3
    erase_close
end

/-- Inference is sound: what it returns erases to the input and is typed at its head type. -/
theorem infer_sound (hsig : sig.WellFormed) (hst : SigFormed sig)
    (h : infer sig s A Γ Δ es c = some a) :
    a.erase = c ∧ CompTy sig s A Γ Δ es c a.ty a.loc := by
  simp only [infer, Option.filter_eq_some_iff] at h
  obtain ⟨h1, h2⟩ := h
  have he : a.erase = c := inferC_erase c h1
  exact ⟨he, he ▸ okC_sound hsig hst a h2⟩

end

/-! The inferred type depends only on the term and the types of the variables: not on the
scope, the abort environment, the effect set, or the variables' localities. So the shortest
capture that works gives the same type as any other. -/

theorem getElem?_fst {α β : Type} {i : Nat} {t1 t2 : α} {m1 m2 : β} {Γ1 Γ2 : List (α × β)} (hΓ : Γ1.map Prod.fst = Γ2.map Prod.fst)
    (h1 : Γ1[i]? = some (t1, m1)) (h2 : Γ2[i]? = some (t2, m2)) : t1 = t2 := by
  have := congrArg (·[i]?) hΓ
  simp only [List.getElem?_map, h1, h2, Option.map_some, Option.some.injEq] at this
  exact this

theorem getElem?_snd {α β : Type} {i : Nat} {t1 t2 : β} {m1 m2 : α} {Δ1 Δ2 : List (α × β)} (hΔ : Δ1.map Prod.snd = Δ2.map Prod.snd)
    (h1 : Δ1[i]? = some (m1, t1)) (h2 : Δ2[i]? = some (m2, t2)) : t1 = t2 := by
  have := congrArg (·[i]?) hΔ
  simp only [List.getElem?_map, h1, h2, Option.map_some, Option.some.injEq] at this
  exact this

theorem enterValues_fst (m : Scope) (vs : List VTy) (Γ : ValueContext) :
    (enterValues m vs Γ).map Prod.fst = vs ++ Γ.map Prod.fst := by
  simp [enterValues, Function.comp_def]

theorem enterContext_snd (m : Scope) (cs : List CTy) (Δ : ComputationContext) :
    (enterContext m cs Δ).map Prod.snd = cs ++ Δ.map Prod.snd := by
  simp [enterContext, Function.comp_def]

theorem bind_fst (ts : List VTy) (m : Scope) (Γ : ValueContext) :
    (ts.map (·, m) ++ Γ).map Prod.fst = ts ++ Γ.map Prod.fst := by
  simp [Function.comp_def]

section
variable {sig : Signature}

mutual
theorem inferV_ty : ∀ {L ab s1 A1 Γ1 Δ1 s2 A2 Γ2 Δ2} (v : Val) {a1 a2 : AVal},
    Γ1.map Prod.fst = Γ2.map Prod.fst → Δ1.map Prod.snd = Δ2.map Prod.snd →
    inferV sig L ab s1 A1 Γ1 Δ1 v = some a1 → inferV sig L ab s2 A2 Γ2 Δ2 v = some a2 → a1.ty = a2.ty
  | _, _, _, _, Γ1, _, _, _, Γ2, _, .var i, _, _, hΓ, _, h1, h2 => by
    rcases e1 : Γ1[i]? with _ | ⟨t1, m1⟩ <;> rcases e2 : Γ2[i]? with _ | ⟨t2, m2⟩ <;>
      simp only [inferV, e1, e2, reduceCtorEq, Option.some.injEq] at h1 h2
    subst h1 h2; exact getElem?_fst hΓ e1 e2
  | _, _, _, _, _, _, _, _, _, _, .tag _, _, _, _, _, h1, h2 => by
    simp only [inferV, Option.some.injEq] at h1 h2; subst h1 h2; rfl
  | _, _, _, _, _, _, _, _, _, _, .tuple vs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferV, pick] at h1 h2
    obtain ⟨_, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [AVal.ty, inferVs_ty vs hΓ hΔ e1 e2]
  | _, _, _, _, _, _, _, _, _, _, .thunk b, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferV, pick] at h1 h2
    obtain ⟨_, -, h1⟩ := List.exists_of_findSome?_eq_some h1
    obtain ⟨_, -, h2⟩ := List.exists_of_findSome?_eq_some h2
    obtain ⟨c1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨c2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    split at h1 <;> split at h2 <;> cases h1 <;> cases h2
    simp only [AVal.ty, inferC_ty b hΓ hΔ e1 e2]
  | _, _, _, _, _, _, _, _, _, _, .roll x t w, _, _, _, _, h1, h2 => by
    simp only [inferV, pick] at h1 h2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
  | _, _, _, _, _, _, _, _, _, _, .unroll w, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferV, pick] at h1 h2
    obtain ⟨w1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨w2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [inferV_ty w hΓ hΔ e1 e2] at h1
    obtain ⟨⟨x, t⟩, k1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨⟨y, u⟩, k2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [k1] at k2; cases k2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
  | _, _, _, _, _, _, _, _, _, _, .cap _ _ _, _, _, _, _, h1, h2 => by
    simp only [inferV, pick] at h1 h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
theorem inferVs_ty : ∀ {L ab s1 A1 Γ1 Δ1 s2 A2 Γ2 Δ2} (vs : List Val) {a1 a2 : List AVal},
    Γ1.map Prod.fst = Γ2.map Prod.fst → Δ1.map Prod.snd = Δ2.map Prod.snd →
    inferVs sig L ab s1 A1 Γ1 Δ1 vs = some a1 → inferVs sig L ab s2 A2 Γ2 Δ2 vs = some a2 →
    AVals.ty a1 = AVals.ty a2
  | _, _, _, _, _, _, _, _, _, _, [], _, _, _, _, h1, h2 => by
    simp only [inferVs, Option.some.injEq] at h1 h2; subst h1 h2; rfl
  | _, _, _, _, _, _, _, _, _, _, v :: vs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferVs] at h1 h2
    obtain ⟨a, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨b, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, f1, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, f2, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [AVals.ty, inferV_ty v hΓ hΔ e1 e2, inferVs_ty vs hΓ hΔ f1 f2]
theorem inferC_ty : ∀ {L ab s1 A1 Γ1 Δ1 es1 s2 A2 Γ2 Δ2 es2} (c : Comp) {a1 a2 : AComp},
    Γ1.map Prod.fst = Γ2.map Prod.fst → Δ1.map Prod.snd = Δ2.map Prod.snd →
    inferC sig L ab s1 A1 Γ1 Δ1 es1 c = some a1 → inferC sig L ab s2 A2 Γ2 Δ2 es2 c = some a2 →
    a1.ty = a2.ty
  | _, _, _, _, _, Δ1, _, _, _, _, Δ2, _, .var i, _, _, _, hΔ, h1, h2 => by
    rcases e1 : Δ1[i]? with _ | ⟨m1, t1⟩ <;> rcases e2 : Δ2[i]? with _ | ⟨m2, t2⟩ <;>
      simp only [inferC, e1, e2, reduceCtorEq, Option.some.injEq] at h1 h2
    subst h1 h2; exact getElem?_snd hΔ e1 e2
  | _, _, _, _, _, _, _, _, _, _, _, _, .ret v, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, Option.map_eq_some_iff] at h1 h2
    obtain ⟨_, e1, rfl⟩ := h1; obtain ⟨_, e2, rfl⟩ := h2
    simp only [AComp.ty, inferV_ty v hΓ hΔ e1 e2]
  | _, _, _, _, _, _, _, _, _, _, _, _, .letE c b, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨c1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨c2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hc := inferC_ty c hΓ hΔ e1 e2
    obtain ⟨t1, k1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨t2, k2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [hc, k2] at k1; cases k1
    obtain ⟨_, f1, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, f2, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [AComp.ty]
    refine inferC_ty b ?_ hΔ f1 f2
    simp [hΓ]
  | _, _, _, _, _, _, _, _, _, _, _, _, .force v, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨w1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨w2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [inferV_ty v hΓ hΔ e1 e2] at h1
    obtain ⟨_, k1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, k2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [k1] at k2; cases k2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .fn fs vs cs b, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨_, -, h1⟩ := List.exists_of_findSome?_eq_some h1
    obtain ⟨_, -, h2⟩ := List.exists_of_findSome?_eq_some h2
    obtain ⟨c1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨c2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    split at h1 <;> split at h2 <;> cases h1 <;> cases h2
    have := inferC_ty b ?_ ?_ e1 e2
    · simp only [AComp.ty, this]
    · simp only [enterValues_fst, hΓ]
    · simp only [enterContext_snd, hΔ]
  | _, _, _, _, _, _, _, _, _, _, _, _, .app f vs cs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨f1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨f2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hf := inferC_ty f hΓ hΔ e1 e2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [hf] at h1
    cases hT : f2.ty <;> simp only [hT, reduceCtorEq] at h1 h2
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
      obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
      rfl
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
      obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
      rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .global n caps, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨f1, d1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨f2, d2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [d1] at d2; cases d2
    obtain ⟨c1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨c2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hc : c1.map (fun a : AVal => a.ty.capOf) = c2.map (fun a : AVal => a.ty.capOf) := by
      have := inferVs_ty caps hΓ hΔ e1 e2
      have l1 : ∀ xs : List AVal, xs.map (fun a : AVal => a.ty.capOf) = (AVals.ty xs).map VTy.capOf := by
        intro xs; induction xs with
        | nil => rfl
        | cons x xs ih => simp [AVals.ty, ih]
      rw [l1, l1, this]
    rw [hc] at h1
    obtain ⟨k1, g1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨k2, g2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [g1] at g2; cases g2
    split at h1
    · rw [if_pos ‹_›] at h2
      obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
      obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
      rfl
    · rw [if_neg ‹_›] at h2
      cases h1; cases h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .bundle fs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨_, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [AComp.ty, inferFields_ty fs hΓ hΔ e1 e2]
  | _, _, _, _, _, _, _, _, _, _, _, _, .bundleApp c tag, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨c1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨c2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [inferC_ty c hΓ hΔ e1 e2] at h1
    cases hT : c2.ty <;> simp only [hT, reduceCtorEq, Option.some.injEq] at h1 h2
    · obtain ⟨_, k1, rfl⟩ := Option.map_eq_some_iff.mp h1
      obtain ⟨_, k2, rfl⟩ := Option.map_eq_some_iff.mp h2
      rw [k1] at k2; cases k2; rfl
    · subst h1 h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .matchE v bs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨w1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨w2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hv := inferV_ty v hΓ hΔ e1 e2
    obtain ⟨k1, f1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨k2, f2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [hv] at f1
    have hk := inferCases_ty bs hΓ hΔ f1 f2
    obtain ⟨_, g1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, g2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [hk, g2] at g1; cases g1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .dup v b, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨w1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨w2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hv := inferV_ty v hΓ hΔ e1 e2
    obtain ⟨_, f1, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, f2, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [AComp.ty]
    refine inferC_ty b ?_ hΔ f1 f2
    simp [hΓ, hv]
  | _, _, _, _, _, _, _, _, _, _, _, _, .drop _, _, _, _, _, h1, h2 => by
    simp only [inferC, Option.map_eq_some_iff] at h1 h2
    obtain ⟨_, -, rfl⟩ := h1; obtain ⟨_, -, rfl⟩ := h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .handler r cs, _, _, _, _, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨_, -, h1⟩ := List.exists_of_findSome?_eq_some h1
    obtain ⟨_, -, h2⟩ := List.exists_of_findSome?_eq_some h2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    split at h1 <;> split at h2 <;> cases h1 <;> cases h2
    rfl
  | _, _, _, _, Γ1, Δ1, _, _, _, Γ2, Δ2, _, .withE bs b, _, _, hΓ, hΔ, h1, h2 => by
    have hct : ctxTypeLabels Γ1 Δ1 = ctxTypeLabels Γ2 Δ2 := by simp only [ctxTypeLabels, hΓ, hΔ]
    simp only [inferC, pick, hct] at h1 h2
    obtain ⟨b1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨b2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hb := inferBindings_ty bs hΓ hΔ e1 e2
    obtain ⟨d1, f1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨d2, f2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hd := inferC_ty b ?_ hΔ f1 f2
    rotate_left
    · simp only [bind_fst, hΓ]
    obtain ⟨r1, g1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨r2, g2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have hh : ∀ xs : List ABinding, ((ABindings.handlers xs).findSome? fun h => h.ty.handlerResult?) =
        (((ABindings.handlers xs).map AComp.ty).findSome? CTy.handlerResult?) := by
      intro xs; simp only [List.findSome?_map, Function.comp_def]
    rw [hh, hb, hd, ← hh] at g1
    rw [g1] at g2; cases g2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .perform v op vs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨w1, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨w2, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    have hv := inferV_ty v hΓ hΔ e1 e2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨k1, g1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨k2, g2, h2⟩ := Option.bind_eq_some_iff.mp h2
    rw [hv, g2] at g1; cases g1
    split at h1
    · obtain ⟨_, o1, rfl⟩ := Option.map_eq_some_iff.mp h1
      obtain ⟨_, o2, rfl⟩ := Option.map_eq_some_iff.mp h2
      rw [o1] at o2; cases o2; rfl
    · cases h1; cases h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .abort _, _, _, _, _, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .abortAt _ _, _, _, _, _, h1, h2 => by
    simp only [inferC, pick] at h1 h2
    obtain ⟨_, -, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨_, -, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .frame _ _ _ _, _, _, _, _, h1, _ => by
    simp only [inferC, reduceCtorEq] at h1
theorem inferFields_ty : ∀ {L ab s1 A1 Γ1 Δ1 es1 s2 A2 Γ2 Δ2 es2} (fs : List (String × Comp))
    {a1 a2 : List AField}, Γ1.map Prod.fst = Γ2.map Prod.fst → Δ1.map Prod.snd = Δ2.map Prod.snd →
    inferFields sig L ab s1 A1 Γ1 Δ1 es1 fs = some a1 → inferFields sig L ab s2 A2 Γ2 Δ2 es2 fs = some a2 →
    AFields.types a1 = AFields.types a2
  | _, _, _, _, _, _, _, _, _, _, _, _, [], _, _, _, _, h1, h2 => by
    simp only [inferFields, Option.some.injEq] at h1 h2; subst h1 h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, (tag, c) :: fs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferFields] at h1 h2
    obtain ⟨a, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨b, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, f1, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, f2, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [AFields.types, inferC_ty c hΓ hΔ e1 e2, inferFields_ty fs hΓ hΔ f1 f2]
theorem inferCases_ty : ∀ {L ab s1 A1 Γ1 Δ1 es1 t mv1 s2 A2 Γ2 Δ2 es2 mv2} (bs : List (Pat × Comp))
    {a1 a2 : List ACase}, Γ1.map Prod.fst = Γ2.map Prod.fst → Δ1.map Prod.snd = Δ2.map Prod.snd →
    inferCases sig L ab s1 A1 Γ1 Δ1 es1 t mv1 bs = some a1 →
    inferCases sig L ab s2 A2 Γ2 Δ2 es2 t mv2 bs = some a2 →
    (ACases.comps a1).map AComp.ty = (ACases.comps a2).map AComp.ty
  | _, _, _, _, _, _, _, _, _, _, _, _, _, _, _, [], _, _, _, _, h1, h2 => by
    simp only [inferCases, Option.some.injEq] at h1 h2; subst h1 h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, _, _, _, (p, b) :: bs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferCases] at h1 h2
    obtain ⟨a, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨b', e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, f1, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, f2, rfl⟩ := Option.map_eq_some_iff.mp h2
    have hb := inferC_ty b ?_ hΔ e1 e2
    · simp only [ACases.comps, List.map_cons, hb, inferCases_ty bs hΓ hΔ f1 f2]
    · simp only [bind_fst, hΓ]
theorem inferBindings_ty : ∀ {L ab s1 A1 Γ1 Δ1 es1 s2 A2 Γ2 Δ2 es2} (bs : List Binding)
    {a1 a2 : List ABinding}, Γ1.map Prod.fst = Γ2.map Prod.fst → Δ1.map Prod.snd = Δ2.map Prod.snd →
    inferBindings sig L ab s1 A1 Γ1 Δ1 es1 bs = some a1 → inferBindings sig L ab s2 A2 Γ2 Δ2 es2 bs = some a2 →
    (ABindings.handlers a1).map AComp.ty = (ABindings.handlers a2).map AComp.ty
  | _, _, _, _, _, _, _, _, _, _, _, _, [], _, _, _, _, h1, h2 => by
    simp only [inferBindings, Option.some.injEq] at h1 h2; subst h1 h2; rfl
  | _, _, _, _, _, _, _, _, _, _, _, _, .mk ns hd :: bs, _, _, hΓ, hΔ, h1, h2 => by
    simp only [inferBindings] at h1 h2
    obtain ⟨a, e1, h1⟩ := Option.bind_eq_some_iff.mp h1
    obtain ⟨b, e2, h2⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, f1, rfl⟩ := Option.map_eq_some_iff.mp h1
    obtain ⟨_, f2, rfl⟩ := Option.map_eq_some_iff.mp h2
    simp only [ABindings.handlers, List.map_cons, inferC_ty hd hΓ hΔ e1 e2, inferBindings_ty bs hΓ hΔ f1 f2]
end

end

/-! Examples, checked by the kernel. -/

example : (infer ⟨[], []⟩ [] [] [] [] [] (.matchE (.tag "a")
    [(.tag "a", .ret (.tag "x")), (.tag "b", .ret (.tag "y"))])).map AComp.ty =
    some (.ret (.union (.tag "x") (.tag "y"))) := by decide +kernel
example : (infer ⟨[], []⟩ [] [] [] [] [] (.force (.thunk (.ret (.tag "a"))))).map AComp.ty =
    some (.ret (.tag "a")) := by decide +kernel
/- Dead code eliminating `bot_v` has the principal type `bot_c`. -/
example : (infer ⟨[], []⟩ [] [] [] [] [] (.fn [] [.bot_v] [] (.force (.var 0)))).map AComp.ty =
    some (.fn [] [.bot_v] [] .bot_c) := by decide +kernel

end Lumo.Soundness.Unified
