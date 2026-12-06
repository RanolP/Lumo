import Lumo.Soundness.UnifiedSignature

set_option linter.unusedSimpArgs false

/-! Inversion of computation typing: every derivation is a syntax-directed head
followed by subtyping and effect widening. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem Included.append_left' {α : Type} {xs ys : List α} (h : Included xs ys) (front : List α) :
    Included (front ++ xs) (front ++ ys) := by
  intro x hx
  rcases List.mem_append.mp hx with hx | hx
  · exact List.mem_append_left _ hx
  · exact List.mem_append_right _ (h x hx)

theorem SubVs.refl' : ∀ ts : List VTy, SubVs ts ts
  | [] => .nil
  | _ :: ts => .cons .refl (SubVs.refl' ts)

theorem SubVs.trans' {a b c : List VTy} (h : SubVs a b) (h' : SubVs b c) : SubVs a c := by
  induction a generalizing b c with
  | nil => cases h; exact h'
  | cons x xs ih =>
    cases h with
    | cons hx hs => cases h' with | cons hy hs' => exact .cons (.trans hx hy) (ih hs hs')

theorem SubCs.trans' {a b c : List CTy} (h : SubCs a b) (h' : SubCs b c) : SubCs a c := by
  induction a generalizing b c with
  | nil => cases h; exact h'
  | cons x xs ih =>
    cases h with
    | cons hx hs => cases h' with | cons hy hs' => exact .cons (.trans hx hy) (ih hs hs')

theorem SubFields.trans' {a b c : List (String × CTy)} (h : SubFields a b) (h' : SubFields b c) :
    SubFields a c := by
  induction a generalizing b c with
  | nil => cases h; exact h'
  | cons x xs ih =>
    cases h with
    | cons hx hs => cases h' with | cons hy hs' => exact .cons (.trans hx hy) (ih hs hs')

theorem SubFields.refl' : ∀ fs : List (String × CTy), SubFields fs fs
  | [] => .nil
  | (_, _) :: fs => .cons .refl (SubFields.refl' fs)

theorem SubCs.refl' : ∀ rs : List CTy, SubCs rs rs
  | [] => .nil
  | _ :: rs => .cons .refl (SubCs.refl' rs)

/- The shape of the larger side of a computation subtype. -/
def SubCShape : CTy → CTy → Prop
  | .ret a, b => ∃ y, b = .ret y ∧ SubV a y
  | .fn es vs cs r, b => ∃ es' vs' cs' r', b = .fn es' vs' cs' r' ∧ Included es es' ∧
      SubVs vs' vs ∧ SubCs cs' cs ∧ SubC r r'
  | .bundle fs, b => ∃ gs, b = .bundle gs ∧ SubFields fs gs
  | .handler r caps, b => ∃ caps', b = .handler r caps' ∧ caps.Perm caps'

theorem SubCShape.refl : ∀ a : CTy, SubCShape a a
  | .ret _ => ⟨_, rfl, .refl⟩
  | .fn es vs cs r => ⟨es, vs, cs, r, rfl, fun _ h => h, SubVs.refl' vs, SubCs.refl' cs, .refl⟩
  | .bundle fs => ⟨fs, rfl, SubFields.refl' fs⟩
  | .handler _ caps => ⟨caps, rfl, .refl caps⟩

theorem subC_shape (h : SubC a b) : SubCShape a b := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case refl r => exact SubCShape.refl r
  case trans a b c _ _ iha ihb =>
    cases a with
    | ret x =>
      obtain ⟨y, rfl, hy⟩ := iha
      obtain ⟨z, rfl, hz⟩ := ihb
      exact ⟨z, rfl, .trans hy hz⟩
    | fn es vs cs r =>
      obtain ⟨es', vs', cs', r', rfl, he, hv, hc, hr⟩ := iha
      obtain ⟨es'', vs'', cs'', r'', rfl, he', hv', hc', hr'⟩ := ihb
      exact ⟨_, _, _, _, rfl, fun x hx => he' x (he x hx), hv'.trans' hv, hc'.trans' hc, .trans hr hr'⟩
    | bundle fs =>
      obtain ⟨gs, rfl, hg⟩ := iha
      obtain ⟨hs, rfl, hh⟩ := ihb
      exact ⟨hs, rfl, hg.trans' hh⟩
    | handler r caps =>
      obtain ⟨c1, rfl, h1⟩ := iha
      obtain ⟨c2, rfl, h2⟩ := ihb
      exact ⟨c2, rfl, h1.trans h2⟩
  case ret a b h _ => exact ⟨b, rfl, h⟩
  case fn he hv hc hr _ _ _ => exact ⟨_, _, _, _, rfl, he, hv, hc, hr⟩
  case bundle h _ => exact ⟨_, rfl, h⟩
  case handler h => exact ⟨_, rfl, h⟩

/- A head type reaches the judged type by subtyping, and then the judged type is formed. -/
def Widen (s : Scope) (q r : CTy) : Prop := q = r ∨ (SubC q r ∧ CWF s [] r)

theorem Widen.cast (h : Widen s q r) (hc : CompTy sig s A Γ Δ es c q) : CompTy sig s A Γ Δ es c r := by
  rcases h with rfl | ⟨hs, hw⟩
  · exact hc
  · exact .sub hc hs hw

theorem Widen.sub (h : Widen s q r) : SubC q r := by
  rcases h with rfl | ⟨hs, _⟩
  · exact .refl
  · exact hs

def HeadTy (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext)
    (es : EffectSet) : Comp → CTy → Prop
  | .var i, r => ∃ sc, Δ[i]? = some (sc, r) ∧ Included sc s ∧ Included r.effects es ∧ CWF s [] r
  | .ret v, r => ∃ t, r = .ret t ∧ ValTy sig s A Γ Δ v t
  | .letE c b, r => ∃ t, CompTy sig s A Γ Δ es c (.ret t) ∧ CompTy sig s A (t :: Γ) Δ es b r
  | .force v, r => ∃ captures, ValTy sig s A Γ Δ v (.thunk captures r)
  | .fn fs vs cs b, r => ∃ q pc, r = .fn fs vs cs q ∧ Included pc s ∧ CWFs pc [] cs ∧
      CWF s [] (.fn fs vs cs q) ∧
      CompTy sig (Resource.call 0 :: Scope.shift s) (shiftAbortEnv A)
        ((vs ++ Γ).map VTy.shift) (enterContext pc cs Δ) fs b q.shift
  | .app f vs cs, r => ∃ fs ts rs, CompTy sig s A Γ Δ es f (.fn fs ts rs r) ∧ Included fs es ∧
      ValsTy sig s A Γ Δ vs ts ∧ CompsTy sig s A Γ Δ cs rs
  | .global n caps, r => ∃ f refs, n = f.name ∧ r = f.type refs ∧ f ∈ sig.functions ∧
      References f.capabilities refs ∧ ValsTy sig s A Γ Δ caps (refs.map VTy.cap) ∧
      Included (refScope refs) s ∧ CWF s [] (f.type refs)
  | .bundle fs, r => ∃ ts, r = .bundle ts ∧ FieldsTy sig s A Γ Δ es fs ts ∧ (fs.map Prod.fst).Nodup
  | .bundleApp c tag, r => ∃ ts, CompTy sig s A Γ Δ es c (.bundle ts) ∧ (tag, r) ∈ ts
  | .matchE v bs, r => ∃ t, ValTy sig s A Γ Δ v t ∧ Exhaustive t bs ∧ CasesTy sig s A Γ Δ es t bs r
  | .dup v b, r => ∃ t, ValTy sig s A Γ Δ v t ∧ CompTy sig s A (t :: Γ) Δ es b r
  | .drop v, r => ∃ t, r = .ret (.tuple []) ∧ ValTy sig s A Γ Δ v t
  | .handler t cs, r => ∃ caps, r = .handler t caps ∧ VWF s [] t ∧ caps.Nodup ∧
      ClausesTy sig s A Γ Δ es t cs caps
  | .withE bs b, r => ∃ (t : VTy) (L : List Nat), r = .ret t ∧ VWF s [] t ∧ ((Bindings.names bs).map Prod.fst).Nodup ∧
      BlockHandlersIndependent sig s A Γ Δ es t bs ∧
      (∀ l, l ∉ L → l ∉ Scope.labels s →
        CompTy sig (capScope l (Bindings.names bs) ++ s) A
          (capTypes l (Bindings.names bs) ++ Γ) Δ
          (capRefs l (Bindings.names bs) ++ es) b (.ret t))
  | .perform c op vs, r => ∃ ref o, r = .ret o.result ∧ ValTy sig s A Γ Δ c (.cap ref) ∧
      OperationAt sig ref.cap op o ∧ ValsTy sig s A Γ Δ vs o.params ∧
      VWF (ResumptionScope s) [] o.result
  | .abort _, _ => False
  | .abortAt l v, q => ∃ t r, q = .ret t ∧ A.lookup l = some r ∧ Resource.abort l ∈ s ∧
      ValTy sig s A Γ Δ v r
  | .frame l ns cs b, q => ∃ r, q = .ret r ∧ l ∉ Scope.labels s ∧ VWF s [] r ∧ (ns.map Prod.fst).Nodup ∧
      FrameClausesTy sig (capScope l ns ++ s) A Γ Δ (capRefs l ns ++ es) l r cs ns ∧
      CompTy sig (Resource.abort l :: (capScope l ns ++ s)) ((l, r) :: A) Γ Δ
        (capRefs l ns ++ es) b (.ret r)

theorem ClausesTy.effects (h : ClausesTy sig s A Γ Δ es r cs caps) (he : Included es fs) :
    ClausesTy sig s A Γ Δ fs r cs caps := by
  cases h with
  | mk L d sd cp bd k => exact .mk L d sd cp (fun cap op o b hc ho hm l hl hs => .effects (bd cap op o b hc ho hm l hl hs) he) k

theorem BlockHandlersIndependent.effects (h : BlockHandlersIndependent sig s A Γ Δ es r bs)
    (he : Included es fs) : BlockHandlersIndependent sig s A Γ Δ fs r bs := by
  induction bs with
  | nil => cases h; exact .nil
  | cons b bs ih => cases h with | cons hh hb => exact .cons (.effects hh he) (ih hb)

theorem FrameClausesTy.effects (h : FrameClausesTy sig s A Γ Δ es l r cs ns) (he : Included es fs) :
    FrameClausesTy sig s A Γ Δ fs l r cs ns := by
  cases h with
  | intro cp sd bd k => exact .intro cp sd (fun a cap op o b hn ho hm => .effects (bd a cap op o b hn ho hm) he) k

theorem FieldsTy.effects {fs0 : List (String × Comp)} (h : FieldsTy sig s A Γ Δ es fs0 ts)
    (he : Included es fs) : FieldsTy sig s A Γ Δ fs fs0 ts := by
  induction fs0 generalizing ts with
  | nil => cases h; exact .nil
  | cons x xs ih => cases h with | cons hc hs => exact .cons (.effects hc he) (ih hs)

theorem CasesTy.effects {bs : List (Pat × Comp)} (h : CasesTy sig s A Γ Δ es t bs r)
    (he : Included es fs) : CasesTy sig s A Γ Δ fs t bs r := by
  induction bs with
  | nil => cases h; exact .nil
  | cons x xs ih => cases h with | cons hp hb hs => exact .cons hp (.effects hb he) (ih hs)

theorem head_effects (h : HeadTy sig s A Γ Δ es c r) (he : Included es fs) : HeadTy sig s A Γ Δ fs c r := by
  cases c with
  | var i => obtain ⟨sc, h1, h2, h3, h4⟩ := h; exact ⟨sc, h1, h2, fun x hx => he x (h3 x hx), h4⟩
  | ret v => simpa only [HeadTy] using h
  | letE c b => obtain ⟨t, hc, hb⟩ := h; exact ⟨t, .effects hc he, .effects hb he⟩
  | force v => simpa only [HeadTy] using h
  | fn => simpa only [HeadTy] using h
  | app f vs cs =>
    obtain ⟨fs0, ts, rs, hf, hi, hv, hc⟩ := h
    exact ⟨fs0, ts, rs, .effects hf he, fun x hx => he x (hi x hx), hv, hc⟩
  | global => simpa only [HeadTy] using h
  | bundle fs =>
    obtain ⟨ts, rfl, hf, hn⟩ := h
    exact ⟨ts, rfl, hf.effects he, hn⟩
  | bundleApp c tag => obtain ⟨ts, hc, hm⟩ := h; exact ⟨ts, .effects hc he, hm⟩
  | matchE v bs =>
    obtain ⟨t, hv, hx, hc⟩ := h
    exact ⟨t, hv, hx, hc.effects he⟩
  | dup v b => obtain ⟨t, hv, hb⟩ := h; exact ⟨t, hv, .effects hb he⟩
  | drop v => simpa only [HeadTy] using h
  | handler t cs =>
    obtain ⟨caps, rfl, hw, hn, hc⟩ := h
    exact ⟨caps, rfl, hw, hn, hc.effects he⟩
  | withE bs b =>
    obtain ⟨t, L, rfl, hw, hn, hh, hb⟩ := h
    exact ⟨t, L, rfl, hw, hn, hh.effects he, fun l hl hs => .effects (hb l hl hs) (Included.append_left' he _)⟩
  | perform => simpa only [HeadTy] using h
  | abort => simp only [HeadTy] at h
  | abortAt => simpa only [HeadTy] using h
  | frame l ns cs b =>
    obtain ⟨r, rfl, hf, hw, hn, hc, hb⟩ := h
    exact ⟨r, rfl, hf, hw, hn, hc.effects (Included.append_left' he _), .effects hb (Included.append_left' he _)⟩

def Exposed (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext)
    (es : EffectSet) (c : Comp) (r : CTy) : Prop :=
  ∃ q, HeadTy sig s A Γ Δ es c q ∧ Widen s q r

theorem expose (h : CompTy sig s A Γ Δ es c r) : Exposed sig s A Γ Δ es c r := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ _ => True)
    (motive_2 := fun s A Γ Δ es c r _ => Exposed sig s A Γ Δ es c r)
    (motive_3 := fun _ _ _ _ _ _ _ => True) (motive_4 := fun _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ => True) (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?var ?ret ?letE ?force ?fn ?app ?global ?bundle ?bundleApp ?matchE ?dup ?drop
    ?handler ?withE ?abortAt ?perform ?frame ?sub ?effects ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  case var => intros; exact ⟨_, ⟨_, by assumption, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case ret => intros; exact ⟨_, ⟨_, rfl, by assumption⟩, .inl rfl⟩
  case letE => intros; exact ⟨_, ⟨_, by assumption, by assumption⟩, .inl rfl⟩
  case force => intros; exact ⟨_, ⟨_, by assumption⟩, .inl rfl⟩
  case fn => intros; exact ⟨_, ⟨_, _, rfl, by assumption, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case app => intros; exact ⟨_, ⟨_, _, _, by assumption, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case global =>
    intros; exact ⟨_, ⟨_, _, rfl, rfl, by assumption, by assumption, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case bundle => intros; exact ⟨_, ⟨_, rfl, by assumption, by assumption⟩, .inl rfl⟩
  case bundleApp => intros; exact ⟨_, ⟨_, by assumption, by assumption⟩, .inl rfl⟩
  case matchE => intros; exact ⟨_, ⟨_, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case dup => intros; exact ⟨_, ⟨_, by assumption, by assumption⟩, .inl rfl⟩
  case drop => intros; exact ⟨_, ⟨_, rfl, by assumption⟩, .inl rfl⟩
  case handler => intros; exact ⟨_, ⟨_, rfl, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case withE =>
    intros; rename_i hb _ _
    exact ⟨_, ⟨_, _, rfl, by assumption, by assumption, by assumption, hb⟩, .inl rfl⟩
  case abortAt => intros; exact ⟨_, ⟨_, _, rfl, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case perform => intros; exact ⟨_, ⟨_, _, rfl, by assumption, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case frame => intros; exact ⟨_, ⟨_, rfl, by assumption, by assumption, by assumption, by assumption, by assumption⟩, .inl rfl⟩
  case sub =>
    intros; rename_i hs hw ih
    obtain ⟨q, hq, hw0⟩ := ih
    exact ⟨q, hq, .inr ⟨.trans hw0.sub hs, hw⟩⟩
  case effects =>
    intros; rename_i he ih
    obtain ⟨q, hq, hw0⟩ := ih
    exact ⟨q, head_effects hq he, hw0⟩

theorem ret_inv (h : CompTy sig s A Γ Δ es (.ret v) (.ret t)) : ValTy sig s A Γ Δ v t := by
  obtain ⟨q, ⟨t0, rfl, hv⟩, hw⟩ := expose h
  rcases hw with he | ⟨hs, hwf⟩
  · cases he; exact hv
  · obtain ⟨y, hy, hsub⟩ := subC_shape hs
    cases hy
    cases hwf with | ret hwf => exact .sub hv hsub hwf

/-- Clause typing only asks which caps a handler provides, not their order. -/
theorem ClausesTy.perm (h : ClausesTy sig s A Γ Δ es r cs caps) (hp : caps.Perm caps') :
    ClausesTy sig s A Γ Δ es r cs caps' := by
  cases h with
  | mk L h1 h2 h3 h4 h5 =>
    refine .mk L (fun cap hc => h1 cap (hp.mem_iff.mpr hc)) (fun cap op ts b hm => ?_)
      (fun cap hc => h3 cap (hp.mem_iff.mpr hc))
      (fun cap op o b hc => h4 cap op o b (hp.mem_iff.mpr hc)) h5
    obtain ⟨hc, ho⟩ := h2 cap op ts b hm
    exact ⟨hp.mem_iff.mp hc, ho⟩

theorem handler_inv (h : CompTy sig s A Γ Δ es (.handler t cs) (.handler r caps)) :
    t = r ∧ VWF s [] r ∧ caps.Nodup ∧ ClausesTy sig s A Γ Δ es r cs caps := by
  obtain ⟨q, ⟨caps0, rfl, hw, hn, hc⟩, hwd⟩ := expose h
  obtain ⟨caps1, he, hp⟩ := subC_shape hwd.sub
  cases he
  exact ⟨rfl, hw, hp.nodup_iff.mp hn, hc.perm hp⟩

end Lumo.Soundness.Unified
