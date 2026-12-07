import Lumo.Soundness.Unified

namespace Lumo.Soundness.Unified

mutual
def Val.FrameFree : Val → Prop
  | .var _ | .tag _ | .cap _ _ _ => True
  | .tuple vs => Vals.FrameFree vs
  | .thunk c => FrameFree c
  | .roll _ _ v | .unroll v => v.FrameFree
def Vals.FrameFree : List Val → Prop
  | [] => True
  | v :: vs => v.FrameFree ∧ Vals.FrameFree vs
def FrameFree : Comp → Prop
  | .var _ => True
  | .ret v | .force v | .abort v | .abortAt _ v | .drop v => v.FrameFree
  | .letE c b => FrameFree c ∧ FrameFree b
  | .fn _ _ _ b => FrameFree b
  | .app f vs cs => FrameFree f ∧ Vals.FrameFree vs ∧ Comps.FrameFree cs
  | .global _ caps => Vals.FrameFree caps
  | .bundle fs => Fields.FrameFree fs
  | .bundleApp c _ => FrameFree c
  | .matchE v bs => v.FrameFree ∧ Cases.FrameFree bs
  | .dup v b => v.FrameFree ∧ FrameFree b
  | .handler _ cs => Clauses.FrameFree cs
  | .withE bs b => Bindings.FrameFree bs ∧ FrameFree b
  | .perform c _ vs => c.FrameFree ∧ Vals.FrameFree vs
  | .frame _ _ _ _ => False
def Comps.FrameFree : List Comp → Prop
  | [] => True
  | c :: cs => FrameFree c ∧ Comps.FrameFree cs
def Fields.FrameFree : List (String × Comp) → Prop
  | [] => True
  | (_, c) :: fs => FrameFree c ∧ Fields.FrameFree fs
def Cases.FrameFree : List (Pat × Comp) → Prop
  | [] => True
  | (_, c) :: cs => FrameFree c ∧ Cases.FrameFree cs
def Clauses.FrameFree : List Clause → Prop
  | [] => True
  | .mk _ _ _ b :: cs => FrameFree b ∧ Clauses.FrameFree cs
def Bindings.FrameFree : List Binding → Prop
  | [] => True
  | .mk _ h :: bs => FrameFree h ∧ Bindings.FrameFree bs
end

mutual
def RuntimeOK : Comp → Prop
  | .var _ => True
  | .ret v | .force v | .abort v | .abortAt _ v | .drop v => v.FrameFree
  | .letE c b => RuntimeOK c ∧ FrameFree b
  | .fn _ _ _ b => FrameFree b
  | .app f vs cs => RuntimeOK f ∧ Vals.FrameFree vs ∧ Comps.FrameFree cs
  | .global _ caps => Vals.FrameFree caps
  | .bundle fs => Fields.FrameFree fs
  | .bundleApp c _ => RuntimeOK c
  | .matchE v bs => v.FrameFree ∧ Cases.FrameFree bs
  | .dup v b => v.FrameFree ∧ FrameFree b
  | .handler _ cs => Clauses.FrameFree cs
  | .withE bs b => Bindings.RuntimeOK bs ∧ FrameFree b
  | .perform c _ vs => c.FrameFree ∧ Vals.FrameFree vs
  | .frame _ _ cs b => Clauses.FrameFree cs ∧ RuntimeOK b
def Bindings.RuntimeOK : List Binding → Prop
  | [] => True
  | .mk _ (.handler _ cs) :: bs => Clauses.FrameFree cs ∧ Bindings.RuntimeOK bs
  | .mk _ h :: bs => RuntimeOK h ∧ Bindings.FrameFree bs
end

/- Global declarations are checked with the complete mutually recursive signature.
The capability parameter references are the only resources available at entry. -/
def Program.WellTyped (p : Program) : Prop :=
  p.signature.WellFormed ∧ ∀ d ∈ p.declarations,
    FrameFree d.body ∧
    CompTy p.signature (refScope (parameterRefs d.capabilities)) [] [] [] []
      (.fn d.effects d.values d.computations d.body)
      (.fn d.effects d.values d.computations d.result) (refScope (parameterRefs d.capabilities))

mutual
theorem frameFree_runtimeOK (c : Comp) (h : FrameFree c) : RuntimeOK c := by
  cases c <;> simp only [FrameFree, RuntimeOK] at h ⊢
  case letE c b => exact ⟨frameFree_runtimeOK c h.1, h.2⟩
  case app f vs cs => exact ⟨frameFree_runtimeOK f h.1, h.2⟩
  case bundleApp c tag => exact frameFree_runtimeOK c h
  case withE bs b => exact ⟨bindings_frameFree_runtimeOK bs h.1, h.2⟩
  all_goals assumption
theorem bindings_frameFree_runtimeOK (bs : List Binding) (h : Bindings.FrameFree bs) :
    Bindings.RuntimeOK bs := by
  cases bs with
  | nil => trivial
  | cons b bs =>
    cases b with
    | mk ns c =>
      obtain ⟨hc, hbs⟩ := h
      cases c <;> simp only [Bindings.RuntimeOK]
      case handler r cs => exact ⟨hc, bindings_frameFree_runtimeOK bs hbs⟩
      all_goals exact ⟨frameFree_runtimeOK _ hc, hbs⟩
end

end Lumo.Soundness.Unified
